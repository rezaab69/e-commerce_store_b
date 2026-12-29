// The Storefront API's reading routes (P3-WP3; API design §10.3). The interceptor has admitted the
// request to the store of its credential; each read opens its own unit of work of that store.
// Every answer carries the tags of what it shows (storefront §8). A list that a new product or
// collection would join has no tag for that, so it is fresh for a moment only.
import { Controller, Inject } from '@nestjs/common';
import {
  type CacheTag,
  cacheTags,
  getStorefrontCollection,
  getStorefrontMenu,
  getStorefrontPolicy,
  getStorefrontProduct,
  getStorefrontSitemap,
  getStorefrontStore,
  getStorefrontTemplate,
  getStorefrontTheme,
  listStorefrontCollectionProducts,
  listStorefrontCollections,
  listStorefrontProducts,
  listStorefrontRecommendations,
  listStorefrontReviews,
  listStorefrontSitemapEntries,
  type RouteInput,
  type RouteReplyBody,
  searchStorefrontProducts,
  type StorefrontMenuItem,
  SITEMAP_PAGE_SIZE,
  suggestStorefrontSearch,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { type Cacheable, cacheable } from '../../../runtime/http/cacheable.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, encodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { AppExtensions } from '../../apps/index.ts';
import { EntitlementsService } from '../../billing/index.ts';
import { ShownContent, ShownPolicies } from '../../content/index.ts';
import { type ShownTheme, ShownThemes } from '../../themes/index.ts';
import { type ResolvedMenuItem, StorefrontMenus } from '../application/storefront-menus.ts';
import { StorefrontReads } from '../application/storefront-reads.ts';
import {
  collectionBody,
  facetsBody,
  imagesBody,
  productBody,
  productTags,
  ratingBody,
  reviewBody,
  summaryBody,
} from './storefront-bodies.ts';
import {
  GetCheckoutSettings,
  GetCustomerAccounts,
  GetTrackingSettings,
  StorefrontDoor,
} from '../../tenancy/index.ts';
import {
  cursorKeyOf,
  cursorValuesOf,
  filterOf,
  listRequest,
  orderOf,
  positionOf,
  referenceOf,
  uuidsOf,
} from './storefront-queries.ts';

type Answer<T extends Parameters<typeof Endpoint>[0]> = Promise<Cacheable<RouteReplyBody<T, 200>>>;

const REVIEW_SORT = 'createdAt:desc';
const REVIEW_POSITION = z.tuple([z.coerce.date(), z.uuid()]);
const LAST_PAGE = { nextCursor: null, hasMore: false };

function found<T>(value: T | null, what: string): T {
  if (value === null) throw new AppErrorException(notFoundError(what));
  return value;
}

function menuItemBody(item: ResolvedMenuItem): StorefrontMenuItem {
  return { title: item.title, href: item.href, items: item.items.map(menuItemBody) };
}

/** Whether the platform's own storefront asks, with a service token. */
function isFirstParty({ actor }: StorefrontCaller['context']): boolean {
  return actor.kind === 'storefront' && actor.client === 'first_party';
}

@Controller()
export class StorefrontController {
  readonly #reads: StorefrontReads;
  readonly #themes: ShownThemes;
  readonly #units: UnitOfWork;
  readonly #menus: StorefrontMenus;
  readonly #accounts: GetCustomerAccounts;
  readonly #checkout: GetCheckoutSettings;
  readonly #tracking: GetTrackingSettings;
  readonly #policies: ShownPolicies;
  readonly #content: ShownContent;
  readonly #door: StorefrontDoor;
  readonly #entitlements: EntitlementsService;
  readonly #extensions: AppExtensions;

  constructor(
    @Inject(StorefrontReads) reads: StorefrontReads,
    @Inject(ShownThemes) themes: ShownThemes,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(StorefrontMenus) menus: StorefrontMenus,
    @Inject(GetCustomerAccounts) accounts: GetCustomerAccounts,
    @Inject(GetCheckoutSettings) checkout: GetCheckoutSettings,
    @Inject(GetTrackingSettings) tracking: GetTrackingSettings,
    @Inject(ShownPolicies) policies: ShownPolicies,
    @Inject(ShownContent) content: ShownContent,
    @Inject(StorefrontDoor) door: StorefrontDoor,
    @Inject(EntitlementsService) entitlements: EntitlementsService,
    @Inject(AppExtensions) extensions: AppExtensions,
  ) {
    this.#extensions = extensions;
    this.#entitlements = entitlements;
    this.#door = door;
    this.#content = content;
    this.#policies = policies;
    this.#accounts = accounts;
    this.#checkout = checkout;
    this.#tracking = tracking;
    this.#reads = reads;
    this.#themes = themes;
    this.#units = units;
    this.#menus = menus;
  }

  /** The body, fresh until one of its tags is invalidated or, with `brief`, for a moment. */
  #answer<T>(
    { profile }: StorefrontCaller,
    body: T,
    tags: readonly CacheTag[],
    freshness: 'tagged' | 'brief' | 'never' = 'tagged',
  ): Cacheable<T> {
    const store = cacheTags.store(encodeTypeId(ID_PREFIXES.store, profile.id));
    return cacheable(body, { tags: [store, ...tags], freshness });
  }

  @Endpoint(getStorefrontStore)
  async store(@CurrentStorefront() caller: StorefrontCaller): Answer<typeof getStorefrontStore> {
    const { profile, context } = caller;
    const { theme, accounts, checkout, tracking, extensions, policies, door } =
      await this.#units.run(context, async () => ({
        theme: await this.#themes.published(),
        accounts: await this.#accounts.execute(),
        checkout: await this.#checkout.execute(),
        tracking: await this.#tracking.execute(),
        extensions: await this.#extensions.shown(),
        policies: await this.#policies.types(),
        door: await this.#door.current(profile.id),
      }));
    const unbranded = await this.#entitlements.has(profile.id, 'branding.remove_badge');
    const reference =
      theme === null
        ? null
        : {
            id: encodeTypeId(ID_PREFIXES.themeInstance, theme.id),
            slug: theme.slug,
            major: theme.major,
            themeVersion: theme.themeVersion,
          };
    return this.#answer(
      caller,
      {
        id: encodeTypeId(ID_PREFIXES.store, profile.id),
        handle: profile.handle,
        name: profile.name,
        status: profile.status,
        countryCode: profile.countryCode,
        currencyCode: profile.currencyCode,
        defaultLocale: profile.defaultLocale,
        timezone: profile.timezone,
        primaryDomain: profile.primaryDomain,
        theme: reference,
        customerAccounts: accounts.enabled,
        checkout: {
          phone: checkout.phone,
          company: checkout.company,
          orderNotes: checkout.orderNotes,
          marketingOptIn: checkout.marketingOptIn,
          termsRequired: checkout.termsRequired,
        },
        tracking: {
          consent: tracking.consent,
          googleAnalyticsId: tracking.googleAnalyticsId,
          metaPixelId: tracking.metaPixelId,
          tagManagerId: tracking.tagManagerId,
        },
        appExtensions: extensions.map(({ appId, consent, handle, kind, name, url }) => ({
          id: `${encodeTypeId(ID_PREFIXES.app, appId)}/${handle}`,
          kind,
          name,
          url,
          consent,
        })),
        policies: [...policies],
        home: { ...door.home },
        isPasswordProtected: door.accessKey !== null,
        showsPlatformBadge: !unbranded,
        // A headless storefront has its own door.
        accessKey: isFirstParty(context) ? door.accessKey : null,
      },
      reference === null ? [] : [cacheTags.theme(reference.id)],
    );
  }

  /** The published theme, or the draft of the preview token, and what `read` gets of it. */
  async #withTheme<T>(
    { context, previewThemeId }: StorefrontCaller,
    read: (theme: ShownTheme) => Promise<T>,
  ): Promise<{ readonly id: string; readonly theme: ShownTheme; readonly value: T }> {
    return this.#units.run(context, async () => {
      const theme = found(
        previewThemeId === null
          ? await this.#themes.published()
          : await this.#themes.draft(previewThemeId),
        'Theme',
      );
      return {
        id: encodeTypeId(ID_PREFIXES.themeInstance, theme.id),
        theme,
        value: await read(theme),
      };
    });
  }

  @Endpoint(getStorefrontTheme)
  async theme(@CurrentStorefront() caller: StorefrontCaller): Answer<typeof getStorefrontTheme> {
    const { id, theme, value } = await this.#withTheme(caller, (shown) =>
      this.#themes.templateKeys(shown),
    );
    const images = await this.#reads.images(caller.context, this.#themes.imageIds(theme));
    const draft = caller.previewThemeId !== null;
    return this.#answer(
      caller,
      {
        id,
        slug: theme.slug,
        major: theme.major,
        themeVersion: theme.themeVersion,
        settings: { ...theme.settings },
        templates: [...value],
        draft,
        images: imagesBody(images),
      },
      draft ? [] : [cacheTags.theme(id)],
      draft ? 'never' : 'tagged',
    );
  }

  @Endpoint(getStorefrontTemplate)
  async template(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontTemplate>,
  ): Answer<typeof getStorefrontTemplate> {
    const { id, theme, value } = await this.#withTheme(caller, (shown) =>
      this.#themes.template(shown, params.key),
    );
    const template = found(value, 'Template');
    const images = await this.#reads.images(caller.context, this.#themes.imageIds(theme, template));
    const draft = caller.previewThemeId !== null;
    return this.#answer(
      caller,
      {
        themeId: id,
        key: template.key,
        document: { ...template.document },
        images: imagesBody(images),
      },
      draft ? [] : [cacheTags.theme(id)],
      draft ? 'never' : 'tagged',
    );
  }

  @Endpoint(listStorefrontProducts)
  async products(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof listStorefrontProducts>,
  ): Answer<typeof listStorefrontProducts> {
    const { currencyCode } = caller.profile;
    if (query.ids !== undefined) {
      const cards = await this.#reads.productsByIds(caller.context, uuidsOf('product', query.ids));
      const data = cards.map((card) => summaryBody(card, currencyCode));
      return this.#answer(
        caller,
        { data, page: LAST_PAGE },
        // Those asked for, not only those shown: one of the others may become active.
        productTags(query.ids.map((id) => ({ id }))),
      );
    }
    const { request, sortKey, positionOf: at } = orProblem(listRequest(query));
    const cards = await this.#reads.products(caller.context, request);
    const listed = pageOf(cards, query.limit, sortKey, ({ product }) => at(product));
    const data = listed.data.map((card) => summaryBody(card, currencyCode));
    return this.#answer(caller, { data, page: listed.page }, productTags(data), 'brief');
  }

  @Endpoint(getStorefrontProduct)
  async product(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontProduct>,
  ): Answer<typeof getStorefrontProduct> {
    const reference = referenceOf('product', params.productHandle);
    const page = found(await this.#reads.product(caller.context, reference), 'Product');
    const body = productBody(page, caller.profile.currencyCode);
    return this.#answer(caller, body, productTags([body]));
  }

  @Endpoint(listStorefrontReviews)
  async reviews(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, query }: RouteInput<typeof listStorefrontReviews>,
  ): Answer<typeof listStorefrontReviews> {
    const position = orProblem(decodeCursor(query.cursor, REVIEW_SORT, REVIEW_POSITION));
    const { productId, reviews, rating } = found(
      await this.#reads.reviews(caller.context, referenceOf('product', params.productHandle), {
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after: position === null ? null : { at: position[0], id: position[1] as Uuid },
        limit: query.limit + 1,
      }),
      'Product',
    );
    const { data, page } = pageOf(reviews, query.limit, REVIEW_SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return this.#answer(
      caller,
      { data: data.map(reviewBody), page, rating: ratingBody(rating) },
      productTags([{ id: encodeTypeId(ID_PREFIXES.product, productId) }]),
    );
  }

  @Endpoint(listStorefrontRecommendations)
  async recommendations(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, query }: RouteInput<typeof listStorefrontRecommendations>,
  ): Answer<typeof listStorefrontRecommendations> {
    const reference = referenceOf('product', params.productHandle);
    const related = found(
      await this.#reads.recommendations(caller.context, reference, query.limit),
      'Product',
    );
    const data = related.products.map((card) => summaryBody(card, caller.profile.currencyCode));
    const of = { id: encodeTypeId(ID_PREFIXES.product, related.of) };
    return this.#answer(caller, { data }, productTags([of, ...data]), 'brief');
  }

  @Endpoint(listStorefrontCollections)
  async collections(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof listStorefrontCollections>,
  ): Answer<typeof listStorefrontCollections> {
    if (query.ids !== undefined) {
      const cards = await this.#reads.collectionsByIds(
        caller.context,
        uuidsOf('collection', query.ids),
      );
      return this.#answer(
        caller,
        { data: cards.map(collectionBody), page: LAST_PAGE },
        query.ids.map((id) => cacheTags.collection(id)),
      );
    }
    const { request, sortKey, positionOf: at } = orProblem(listRequest(query));
    const cards = await this.#reads.collections(caller.context, request);
    const listed = pageOf(cards, query.limit, sortKey, ({ collection }) => at(collection));
    const data = listed.data.map(collectionBody);
    return this.#answer(
      caller,
      { data, page: listed.page },
      data.map(({ id }) => cacheTags.collection(id)),
      'brief',
    );
  }

  @Endpoint(getStorefrontCollection)
  async collection(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontCollection>,
  ): Answer<typeof getStorefrontCollection> {
    const reference = referenceOf('collection', params.collectionHandle);
    const card = found(await this.#reads.collection(caller.context, reference), 'Collection');
    const body = collectionBody(card);
    return this.#answer(caller, body, [cacheTags.collection(body.id)]);
  }

  @Endpoint(getStorefrontSitemap)
  async sitemap(
    @CurrentStorefront() caller: StorefrontCaller,
  ): Answer<typeof getStorefrontSitemap> {
    // A product that is published or hidden changes the counts: they are fresh for a moment.
    const catalog = await this.#reads.shownCounts(caller.context);
    const content = await this.#units.run(caller.context, () => this.#content.counts());
    return this.#answer(caller, { ...catalog, ...content }, [], 'brief');
  }

  @Endpoint(listStorefrontSitemapEntries)
  async sitemapEntries(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, query }: RouteInput<typeof listStorefrontSitemapEntries>,
  ): Answer<typeof listStorefrontSitemapEntries> {
    const { resource } = params;
    const page = { offset: (query.page - 1) * SITEMAP_PAGE_SIZE, limit: SITEMAP_PAGE_SIZE };
    const entries =
      resource === 'products' || resource === 'collections'
        ? await this.#reads.sitemapEntries(caller.context, resource, page)
        : await this.#units.run(caller.context, () => this.#content.entries(resource, page));
    const data = entries.map(({ handle, updatedAt }) => ({
      handle,
      updatedAt: updatedAt.toISOString(),
    }));
    return this.#answer(caller, { data }, [], 'brief');
  }

  @Endpoint(getStorefrontMenu)
  async menu(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontMenu>,
  ): Answer<typeof getStorefrontMenu> {
    const menu = found(
      await this.#menus.menu(caller.context, referenceOf('menu', params.menuHandle)),
      'Menu',
    );
    const id = encodeTypeId(ID_PREFIXES.menu, menu.id);
    return this.#answer(
      caller,
      { id, handle: menu.handle, title: menu.title, items: menu.items.map(menuItemBody) },
      [
        cacheTags.menu(id),
        // A product or collection it links to may be renamed, published or hidden.
        ...menu.products.map((product) =>
          cacheTags.product(encodeTypeId(ID_PREFIXES.product, product)),
        ),
        ...menu.collections.map((collection) =>
          cacheTags.collection(encodeTypeId(ID_PREFIXES.collection, collection)),
        ),
        ...menu.pages.map((page) => cacheTags.page(encodeTypeId(ID_PREFIXES.page, page))),
        ...menu.blogs.map((blog) => cacheTags.blog(encodeTypeId(ID_PREFIXES.blog, blog))),
      ],
    );
  }

  /** The tag of the store, which every answer has, covers it: a policy changes rarely. */
  @Endpoint(getStorefrontPolicy)
  async policy(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontPolicy>,
  ): Answer<typeof getStorefrontPolicy> {
    const { type, bodyHtml, updatedAt } = found(
      await this.#units.run(caller.context, () => this.#policies.get(params.policyType)),
      'Policy',
    );
    return this.#answer(caller, { type, bodyHtml, updatedAt: updatedAt.toISOString() }, []);
  }

  @Endpoint(listStorefrontCollectionProducts)
  async collectionProducts(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, query }: RouteInput<typeof listStorefrontCollectionProducts>,
  ): Answer<typeof listStorefrontCollectionProducts> {
    const filter = filterOf(query);
    const cursorKey = cursorKeyOf(query.sort, filter);
    const page = orProblem(
      await this.#reads.collectionProducts(
        caller.context,
        referenceOf('collection', params.collectionHandle),
        {
          order: orderOf(query.sort),
          filter,
          facets: query.facets,
          position: orProblem(positionOf(query.cursor, cursorKey, filter !== null)),
          limit: query.limit,
        },
      ),
    );
    const { currencyCode } = caller.profile;
    const data = page.products.map((card) => summaryBody(card, currencyCode));
    const { next } = page;
    const nextCursor = next === null ? null : encodeCursor(cursorKey, cursorValuesOf(next));
    return this.#answer(
      caller,
      {
        data,
        page: { nextCursor, hasMore: next !== null },
        facets: facetsBody(page.facets, currencyCode),
      },
      [
        cacheTags.collection(encodeTypeId(ID_PREFIXES.collection, page.collectionId)),
        ...productTags(data),
      ],
      filter === null && !query.facets ? 'tagged' : 'brief',
    );
  }

  @Endpoint(searchStorefrontProducts)
  async search(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof searchStorefrontProducts>,
  ): Answer<typeof searchStorefrontProducts> {
    const filter = filterOf(query);
    const cursorKey = cursorKeyOf(query.sort, filter, query.q);
    const position = orProblem(positionOf(query.cursor, cursorKey, true));
    const page = orProblem(
      await this.#reads.search(caller.context, {
        q: query.q,
        order: orderOf(query.sort),
        filter,
        facets: query.facets,
        offset: position?.kind === 'offset' ? position.offset : 0,
        limit: query.limit,
      }),
    );
    const { currencyCode } = caller.profile;
    const data = page.products.map((card) => summaryBody(card, currencyCode));
    const nextCursor =
      page.next === null
        ? null
        : encodeCursor(cursorKey, cursorValuesOf({ kind: 'offset', offset: page.next }));
    // A product that starts to match appears with the next answer: results are fresh briefly.
    return this.#answer(
      caller,
      {
        data,
        page: { nextCursor, hasMore: page.next !== null },
        total: page.total,
        facets: facetsBody(page.facets, currencyCode),
      },
      productTags(data),
      'brief',
    );
  }

  @Endpoint(suggestStorefrontSearch)
  async suggest(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof suggestStorefrontSearch>,
  ): Answer<typeof suggestStorefrontSearch> {
    const found = orProblem(await this.#reads.suggest(caller.context, query.q, query.limit));
    const products = found.products.map((card) => summaryBody(card, caller.profile.currencyCode));
    const collections = found.collections.map(({ id, handle, title }) => ({
      id: encodeTypeId(ID_PREFIXES.collection, id),
      handle,
      title,
    }));
    return this.#answer(
      caller,
      { products, collections },
      [...productTags(products), ...collections.map(({ id }) => cacheTags.collection(id))],
      'brief',
    );
  }
}
