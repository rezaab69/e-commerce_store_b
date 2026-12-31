// The catalog for a storefront (P3.3.2; API design §10.3): products and collections from the
// catalog, with their images from the media library and whether they can be bought from inventory.
// A filtered collection page takes its products' identifiers from the search engine, between two
// units of work and never inside one, and reads the products from the catalog again: an index
// that is behind can show a page a product short, never one shoppers may not see. Search and its
// suggestions (P3.7.1) follow the same rule.
import { SEARCH_RESULTS_MAX } from '@sb/contracts';
import {
  type AppError,
  appError,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type {
  ShownCollection,
  ShownProduct,
  ShownProductDetails,
  ShownReference,
  SitemapEntry,
} from '../../catalog/index.ts';
import type { MediaAccess } from '../../media/index.ts';
import type { ShownMetafield } from '../../metafields/index.ts';
import type { ProductRating, ReviewRecord } from '../../reviews/index.ts';
import type { FilteredOrder, ProductFacets, ProductFilter } from '../../search/index.ts';
import type { Outcome, StorefrontCatalogDependencies } from './ports.ts';

type MediaView =
  Awaited<ReturnType<MediaAccess['views']>> extends ReadonlyMap<Uuid, infer V> ? V : never;

type Images = ReadonlyMap<Uuid, MediaView>;

/** A product for a list, with its image and which of its variants can be bought. */
export interface ProductCard {
  readonly product: ShownProduct;
  readonly image: MediaView | null;
  readonly secondImage: MediaView | null;
  readonly forSale: ReadonlyMap<Uuid, boolean>;
  /** `null` without a published review. */
  readonly rating: ProductRating | null;
}

/** The merchant's own fields that shoppers can be shown, by the record they are of. */
type OwnFields = ReadonlyMap<Uuid, readonly ShownMetafield[]>;

export interface ProductPage {
  readonly product: ShownProductDetails;
  readonly images: readonly MediaView[];
  readonly forSale: ReadonlyMap<Uuid, boolean>;
  readonly rating: ProductRating | null;
  /** Of the product and of its variants. */
  readonly metafields: OwnFields;
}

export interface ReviewsPage {
  readonly productId: Uuid;
  readonly reviews: readonly ReviewRecord[];
  readonly rating: ProductRating | null;
}

export interface CollectionCard {
  readonly collection: ShownCollection;
  readonly image: MediaView | null;
  /** Of the collection by itself; none in lists. */
  readonly metafields: OwnFields;
}

type PageQuery = Parameters<StorefrontCatalogDependencies['catalog']['products']>[0];

/** The order of a collection's products: its own, or one a shopper chose. */
export type CollectionOrder = FilteredOrder | null;

type SortOrder = ShownCollection['sortOrder'];

/** Where the next page starts: after a product, or at an offset in the search engine's answer. */
export type CollectionPosition =
  | {
      readonly kind: 'after';
      /** The order the value is of: the merchant may change the collection's between two pages. */
      readonly sortOrder: SortOrder;
      readonly value: string | number;
      readonly id: Uuid;
    }
  | { readonly kind: 'offset'; readonly offset: number };

export interface CollectionPageRequest {
  readonly order: CollectionOrder;
  /** `null` without filters. */
  readonly filter: ProductFilter | null;
  readonly facets: boolean;
  readonly position: CollectionPosition | null;
  readonly limit: number;
}

export interface CollectionPage {
  readonly collectionId: Uuid;
  readonly products: readonly ProductCard[];
  readonly next: CollectionPosition | null;
  /** `null` when not asked for, or when the engine did not answer. */
  readonly facets: ProductFacets | null;
}

export interface SearchRequest {
  /** The words, trimmed. */
  readonly q: string;
  /** `null` for the most relevant first. */
  readonly order: FilteredOrder | null;
  readonly filter: ProductFilter | null;
  readonly facets: boolean;
  readonly offset: number;
  readonly limit: number;
}

export interface SearchPage {
  readonly products: readonly ProductCard[];
  /** As the engine estimates it. */
  readonly total: number;
  /** The offset of the next page; `null` on the last. */
  readonly next: number | null;
  /** `null` when not asked for. */
  readonly facets: ProductFacets | null;
}

export interface Suggestions {
  readonly products: readonly ProductCard[];
  readonly collections: readonly ShownCollection[];
}

/** The most products a filtered page in the merchant's order looks at: a manual collection's all. */
const MANUAL_MAX = 5_000;

const NO_FIELDS: OwnFields = new Map();

const COLLECTION_NOT_FOUND = notFoundError('Collection');
const REORDERED = validationError([
  {
    path: 'cursor',
    code: 'invalid_cursor',
    message: 'The collection’s order has changed since. Start again from the first page.',
  },
]);
const ENGINE_UNAVAILABLE = appError(
  'provider_unavailable',
  'Filters are unavailable for a moment. The collection can be read without them.',
);
const SEARCH_UNAVAILABLE = appError(
  'provider_unavailable',
  'Search is unavailable for a moment. Try again shortly.',
);

/** The stored sort order of a choice. */
function sortOrderOf({ by, direction }: FilteredOrder): SortOrder {
  return by === 'createdAt' ? `created_${direction}` : `${by}_${direction}`;
}

/** A stored sort order as the engine sorts; `null` for the merchant's own, which it does not know. */
function engineOrderOf(sortOrder: SortOrder): FilteredOrder | null {
  switch (sortOrder) {
    case 'manual':
      return null;
    case 'title_asc':
      return { by: 'title', direction: 'asc' };
    case 'title_desc':
      return { by: 'title', direction: 'desc' };
    case 'price_asc':
      return { by: 'price', direction: 'asc' };
    case 'price_desc':
      return { by: 'price', direction: 'desc' };
    case 'created_asc':
      return { by: 'createdAt', direction: 'asc' };
    case 'created_desc':
      return { by: 'createdAt', direction: 'desc' };
  }
}

export class StorefrontReads {
  readonly #deps: StorefrontCatalogDependencies;

  constructor(deps: StorefrontCatalogDependencies) {
    this.#deps = deps;
  }

  products(context: StoreContext, page: PageQuery): Promise<readonly ProductCard[]> {
    return this.#deps.inStore(context, async () =>
      this.#cards(await this.#deps.catalog.products(page)),
    );
  }

  productsByIds(context: StoreContext, ids: readonly Uuid[]): Promise<readonly ProductCard[]> {
    return this.#deps.inStore(context, async () =>
      this.#cards(await this.#deps.catalog.productsByIds(ids)),
    );
  }

  product(context: StoreContext, reference: ShownReference): Promise<ProductPage | null> {
    return this.#deps.inStore(context, async () => {
      const product = await this.#deps.catalog.product(reference);
      if (product === null) return null;
      const views = await this.#deps.media.views(product.mediaIds);
      return {
        product,
        images: product.mediaIds.flatMap((id) => views.get(id) ?? []),
        forSale: await this.#forSale([product]),
        rating: (await this.#deps.reviews.ratingsOf([product.id])).get(product.id) ?? null,
        metafields: await this.#deps.metafields.shown([
          product.id,
          ...product.variants.map(({ id }) => id),
        ]),
      };
    });
  }

  /** The published reviews of a product shoppers can see, and what they add up to (CAT-011). */
  reviews(
    context: StoreContext,
    reference: ShownReference,
    page: Parameters<StorefrontCatalogDependencies['reviews']['published']>[1],
  ): Promise<ReviewsPage | null> {
    return this.#deps.inStore(context, async () => {
      const product = await this.#deps.catalog.product(reference);
      if (product === null) return null;
      return {
        productId: product.id,
        reviews: await this.#deps.reviews.published(product.id, page),
        rating: (await this.#deps.reviews.ratingsOf([product.id])).get(product.id) ?? null,
      };
    });
  }

  recommendations(
    context: StoreContext,
    reference: ShownReference,
    limit: number,
  ): Promise<{ readonly of: Uuid; readonly products: readonly ProductCard[] } | null> {
    return this.#deps.inStore(context, async () => {
      const product = await this.#deps.catalog.product(reference);
      if (product === null) return null;
      const related = await this.#deps.catalog.related(product, limit);
      return { of: product.id, products: await this.#cards(related) };
    });
  }

  /** Library images by identifier, in the order given; missing ones are left out. */
  images(context: StoreContext, ids: readonly Uuid[]): Promise<readonly MediaView[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.#deps.inStore(context, async () => {
      const views = await this.#images(ids);
      return ids.flatMap((id) => views.get(id) ?? []);
    });
  }

  collections(context: StoreContext, page: PageQuery): Promise<readonly CollectionCard[]> {
    return this.#deps.inStore(context, async () =>
      this.#collectionCards(await this.#deps.catalog.collections(page)),
    );
  }

  /** How many products and collections shoppers can see (P3.8.3). */
  shownCounts(
    context: StoreContext,
  ): Promise<{ readonly products: number; readonly collections: number }> {
    return this.#deps.inStore(context, () => this.#deps.catalog.shownCounts());
  }

  /** A page of a sitemap: the handles of what shoppers can see, and when each last changed. */
  sitemapEntries(
    context: StoreContext,
    resource: 'products' | 'collections',
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly SitemapEntry[]> {
    return this.#deps.inStore(context, () => this.#deps.catalog.sitemapEntries(resource, page));
  }

  collectionsByIds(
    context: StoreContext,
    ids: readonly Uuid[],
  ): Promise<readonly CollectionCard[]> {
    return this.#deps.inStore(context, async () =>
      this.#collectionCards(await this.#deps.catalog.collectionsByIds(ids)),
    );
  }

  collection(context: StoreContext, reference: ShownReference): Promise<CollectionCard | null> {
    return this.#deps.inStore(context, async () => {
      const collection = await this.#deps.catalog.collection(reference);
      if (collection === null) return null;
      const [card] = await this.#collectionCards([collection]);
      if (card === undefined) return null;
      return { ...card, metafields: await this.#deps.metafields.shown([collection.id]) };
    });
  }

  async collectionProducts(
    context: StoreContext,
    reference: ShownReference,
    request: CollectionPageRequest,
  ): Outcome<CollectionPage> {
    return request.filter === null
      ? this.#wholeCollection(context, reference, request)
      : this.#filteredCollection(context, reference, request, request.filter);
  }

  /** From the database alone; only the facets need the engine, and the page goes without them. */
  async #wholeCollection(
    context: StoreContext,
    reference: ShownReference,
    { order, facets, position, limit }: CollectionPageRequest,
  ): Outcome<CollectionPage> {
    const after = position?.kind === 'after' ? position : null;
    const page = await this.#deps.inStore(context, async () => {
      const collection = await this.#deps.catalog.collection(reference);
      if (collection === null) return err(COLLECTION_NOT_FOUND);
      const sortOrder = order === null ? collection.sortOrder : sortOrderOf(order);
      if (after !== null && after.sortOrder !== sortOrder) return err(REORDERED);
      const rows = await this.#deps.catalog.collectionProducts({
        collectionId: collection.id,
        sortOrder,
        after: after === null ? null : { value: after.value, id: after.id },
        limit: limit + 1,
      });
      const shown = rows.slice(0, limit);
      const last = shown.at(-1);
      return ok({
        collectionId: collection.id,
        products: await this.#cards(
          await this.#deps.catalog.productsByIds(shown.map(({ id }) => id)),
        ),
        next:
          rows.length > limit && last !== undefined
            ? ({ kind: 'after', sortOrder, value: last.sortValue, id: last.id } as const)
            : null,
      });
    });
    if (!page.ok) return page;
    if (!facets) return ok({ ...page.value, facets: null });
    const counted = await this.#fromEngine(() =>
      this.#deps.filtering.facets(
        { storeId: context.storeId, collectionId: page.value.collectionId },
        {},
      ),
    );
    return ok({ ...page.value, facets: counted.ok ? counted.value : null });
  }

  async #filteredCollection(
    context: StoreContext,
    reference: ShownReference,
    { order, facets, position, limit }: CollectionPageRequest,
    filter: ProductFilter,
  ): Outcome<CollectionPage> {
    const collection = await this.#deps.inStore(context, () =>
      this.#deps.catalog.collection(reference),
    );
    if (collection === null) return err(COLLECTION_NOT_FOUND);
    const { filtering, catalog } = this.#deps;
    const store = { storeId: context.storeId, collectionId: collection.id };
    const offset = position?.kind === 'offset' ? position.offset : 0;
    const engineOrder = order ?? engineOrderOf(collection.sortOrder);
    const answer = await this.#fromEngine(() =>
      Promise.all([
        filtering.matching(
          store,
          filter,
          engineOrder === null
            ? { order: null, offset: 0, limit: MANUAL_MAX }
            : { order: engineOrder, offset, limit: limit + 1 },
        ),
        facets ? filtering.facets(store, filter) : null,
      ]),
    );
    if (!answer.ok) return answer;
    const [matching, counted] = answer.value;
    return this.#deps.inStore(context, async () => {
      const ids =
        engineOrder === null
          ? await catalog.inMerchantOrder(collection.id, matching, { offset, limit: limit + 1 })
          : matching;
      return ok({
        collectionId: collection.id,
        products: await this.#cards(await catalog.productsByIds(ids.slice(0, limit))),
        next: ids.length > limit ? { kind: 'offset' as const, offset: offset + limit } : null,
        facets: counted,
      });
    });
  }

  /** The active products that hold the words, and the facets of all of them when asked. */
  async search(context: StoreContext, request: SearchRequest): Outcome<SearchPage> {
    const { q, order, offset, limit } = request;
    const filter = request.filter ?? {};
    const { filtering } = this.#deps;
    const answer = await this.#fromEngine(
      () =>
        Promise.all([
          filtering.search(context.storeId, q, filter, { order, offset, limit: limit + 1 }),
          request.facets ? filtering.facets({ storeId: context.storeId }, filter, q) : null,
        ]),
      SEARCH_UNAVAILABLE,
    );
    if (!answer.ok) return answer;
    const [{ ids, total }, facets] = answer.value;
    const products = await this.#deps.inStore(context, async () =>
      this.#cards(await this.#deps.catalog.productsByIds(ids.slice(0, limit))),
    );
    const end = offset + limit;
    return ok({
      products,
      total,
      next: ids.length > limit && end < SEARCH_RESULTS_MAX ? end : null,
      facets,
    });
  }

  /**
   * What a shopper may be typing: the most relevant active products, and the published collections
   * whose title holds every word.
   */
  async suggest(context: StoreContext, q: string, limit: number): Outcome<Suggestions> {
    const words = q.trim();
    const found = await this.#fromEngine(
      () => this.#deps.filtering.suggest(context.storeId, words, limit),
      SEARCH_UNAVAILABLE,
    );
    if (!found.ok) return found;
    return ok(
      await this.#deps.inStore(context, async () => ({
        products: await this.#cards(await this.#deps.catalog.productsByIds(found.value)),
        collections: await this.#deps.catalog.collectionsMatching(
          words.split(/\s+/u).filter((word) => word !== ''),
          limit,
        ),
      })),
    );
  }

  async #fromEngine<T>(
    ask: () => Promise<T>,
    unavailable: AppError = ENGINE_UNAVAILABLE,
  ): Promise<Result<T, AppError>> {
    try {
      return ok(await ask());
    } catch (error) {
      this.#deps.onEngineFailure(error);
      return err(unavailable);
    }
  }

  #forSale(products: readonly ShownProduct[]): Promise<ReadonlyMap<Uuid, boolean>> {
    return this.#deps.availability.forSale(
      products.flatMap(({ variants }) => variants.map(({ id }) => id)),
    );
  }

  async #images(ids: readonly (Uuid | null)[]): Promise<Images> {
    return this.#deps.media.views(ids.filter((id) => id !== null));
  }

  async #cards(products: readonly ShownProduct[]): Promise<readonly ProductCard[]> {
    const images = await this.#images(
      products.flatMap(({ mediaId, secondMediaId }) => [mediaId, secondMediaId]),
    );
    const viewOf = (id: Uuid | null) => (id === null ? null : (images.get(id) ?? null));
    const forSale = await this.#forSale(products);
    const ratings = await this.#deps.reviews.ratingsOf(products.map(({ id }) => id));
    return products.map((product) => ({
      product,
      image: viewOf(product.mediaId),
      secondImage: viewOf(product.secondMediaId),
      forSale,
      rating: ratings.get(product.id) ?? null,
    }));
  }

  async #collectionCards(
    collections: readonly ShownCollection[],
  ): Promise<readonly CollectionCard[]> {
    const images = await this.#images(collections.map(({ mediaId }) => mediaId));
    return collections.map((collection) => ({
      collection,
      image: collection.mediaId === null ? null : (images.get(collection.mediaId) ?? null),
      metafields: NO_FIELDS,
    }));
  }
}
