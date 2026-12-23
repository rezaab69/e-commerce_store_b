// The Storefront API's reading routes (API design §10.3; API-002): what a storefront, the platform's
// or a headless one, needs to render a store. The store comes from the request's credential, never
// from the path. Shoppers see active products and published collections and themes only; drafts
// of a theme need a preview token (storefront §11). Every response carries an `ETag` and the cache
// tags of what it shows (storefront §8).
import { parseOptionFilterValue } from '@sb/core';
import { z } from 'zod';

import { AMOUNT_MAX, ProductId, VariantId } from './catalog.ts';
import { CollectionId } from './collections.ts';
import { listOf, pageQuery, rangeFilter, SEARCH_MAX_LENGTH, sortParam } from './list.ts';
import { FocalPoint, MediaId } from './media.ts';
import { MenuId } from './menus.ts';
import { PolicyTypeName } from './policies.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StorefrontCheckoutSettings } from './settings.ts';
import { STORE_STATUSES, StoreId } from './tenancy.ts';
import { TemplateDocument, TemplateKey, ThemeInstanceId } from './themes.ts';

const tags = ['Store'];
const themeTags = ['Theme'];
const catalogTags = ['Catalog'];
const searchTags = ['Search'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

/** The most products or collections `ids` may name. */
export const STOREFRONT_IDS_MAX = 100;
export const RECOMMENDATIONS_MAX = 12;
/** The most products, and the most collections, a suggestion answers. */
export const SUGGESTIONS_MAX = 10;
/** How far search results page: the search engine's limit of hits a query reaches. */
export const SEARCH_RESULTS_MAX = 1_000;
/** The most values of one filter, such as three vendors. */
const FILTER_VALUES_MAX = 50;
const FILTER_VALUE_MAX_LENGTH = 255;

export const Money = z
  .object({
    amount: z.int().nonnegative().meta({ description: 'In minor units of the currency.' }),
    currency: z.string().meta({ description: 'ISO 4217.', examples: ['EUR'] }),
  })
  .meta({ id: 'Money' });

export const StorefrontImage = z
  .object({
    id: MediaId,
    url: z.string().meta({ description: 'The widest version of the image.' }),
    width: z.int().positive().meta({ description: 'Of the original, in pixels.' }),
    height: z.int().positive(),
    alt: z.string().meta({ description: 'Empty when the merchant gave none.' }),
    focalPoint: FocalPoint.nullable(),
    sizes: z
      .array(z.object({ width: z.int().positive(), url: z.string() }))
      .min(1)
      .meta({ description: 'Versions at its own aspect ratio, narrowest first, for a `srcset`.' }),
    placeholder: z
      .string()
      .regex(/^#[0-9a-f]{6}$/)
      .nullable()
      .meta({
        description:
          'Its color on average, `#rrggbb`, to show in its place while it loads; `null` when ' +
          'not known, and for an image that is transparent anywhere.',
      }),
  })
  .meta({ id: 'StorefrontImage' });

const Seo = z
  .object({ title: z.string().nullable(), description: z.string().nullable() })
  .meta({ id: 'StorefrontSeo', description: 'For search engines; `null` falls back.' });

const productSummaryFields = {
  id: ProductId,
  handle: z.string(),
  title: z.string(),
  vendor: z.string().nullable(),
  featuredImage: StorefrontImage.nullable(),
  price: Money.meta({ description: 'The lowest price of its variants.' }),
  compareAtPrice: Money.nullable().meta({
    description: 'The former price of the variant `price` comes from, when it is higher.',
  }),
  priceVaries: z.boolean().meta({ description: 'Whether the variants’ prices differ.' }),
  available: z.boolean().meta({ description: 'Whether some variant can be bought.' }),
};

export const StorefrontProductSummary = z
  .object(productSummaryFields)
  .meta({ id: 'StorefrontProductSummary', description: 'A product as lists and cards show it.' });

export const StorefrontVariant = z
  .object({
    id: VariantId,
    title: z.string(),
    sku: z.string().nullable(),
    options: z.array(z.string()).meta({ description: 'One value per option, in their order.' }),
    price: Money,
    compareAtPrice: Money.nullable(),
    available: z.boolean(),
    imageId: MediaId.nullable().meta({ description: 'One of the product’s `images`.' }),
  })
  .meta({ id: 'StorefrontVariant' });

export const StorefrontProduct = z
  .object({
    ...productSummaryFields,
    descriptionHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    productType: z.string().nullable(),
    tags: z.array(z.string()),
    images: z.array(StorefrontImage),
    options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
    variants: z.array(StorefrontVariant).min(1),
    seo: Seo,
    publishedAt: Timestamp.nullable(),
    updatedAt: Timestamp,
  })
  .meta({ id: 'StorefrontProduct' });

const StorefrontProductList = listOf(StorefrontProductSummary).meta({
  id: 'StorefrontProductList',
});

const StorefrontRecommendations = z
  .object({ data: z.array(StorefrontProductSummary) })
  .meta({ id: 'StorefrontRecommendations' });

export const StorefrontCollection = z
  .object({
    id: CollectionId,
    handle: z.string(),
    title: z.string(),
    descriptionHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    image: StorefrontImage.nullable(),
    seo: Seo,
    updatedAt: Timestamp,
  })
  .meta({ id: 'StorefrontCollection' });

export const StorefrontPolicy = z
  .object({
    type: PolicyTypeName,
    bodyHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    updatedAt: Timestamp,
  })
  .meta({ id: 'StorefrontPolicy', description: 'A policy of the store (CNT-005).' });

export interface StorefrontMenuItem {
  title: string;
  href: string;
  items: StorefrontMenuItem[];
}

export const StorefrontMenuItem: z.ZodType<StorefrontMenuItem> = z
  .object({
    title: z.string(),
    href: z.string().meta({
      description:
        'A store path (`/collections/lamps`) or the merchant’s own address, ready to link to.',
    }),
    get items() {
      return z.array(StorefrontMenuItem);
    },
  })
  .meta({ id: 'StorefrontMenuItem' });

export const StorefrontMenu = z
  .object({
    id: MenuId,
    handle: z.string(),
    title: z.string(),
    items: z.array(StorefrontMenuItem).meta({
      description:
        'The items shoppers can follow, in order. An item that links to something they cannot ' +
        'see, such as a draft product, is left out with its children.',
    }),
  })
  .meta({ id: 'StorefrontMenu', description: 'A navigation menu (CNT-001).' });

const StorefrontCollectionList = listOf(StorefrontCollection).meta({
  id: 'StorefrontCollectionList',
});

const FacetValue = z
  .object({ value: z.string(), count: z.int().nonnegative() })
  .meta({ id: 'StorefrontFacetValue' });

export const StorefrontFacets = z
  .object({
    vendors: z.array(FacetValue),
    productTypes: z.array(FacetValue),
    tags: z.array(FacetValue),
    availability: z.object({
      available: z.int().nonnegative(),
      unavailable: z.int().nonnegative(),
    }),
    price: z
      .object({ min: Money, max: Money })
      .nullable()
      .meta({ description: 'The range of the products’ lowest prices; `null` without products.' }),
    options: z.array(z.object({ name: z.string(), values: z.array(FacetValue) })).meta({
      description:
        'Each option by name, case aside, the one whose values count most first. Filter by a ' +
        'value with `option`, written as `optionFilterValue` writes it. At most 100 values in all.',
    }),
  })
  .meta({
    id: 'StorefrontFacets',
    description:
      'What the collection can be filtered by, the most frequent values first. The counts of a ' +
      'facet follow every filter but its own, so that a second value of it can be added.',
  });

export const StorefrontCollectionProducts = listOf(StorefrontProductSummary)
  .extend({
    facets: StorefrontFacets.nullable().meta({
      description: '`null` unless asked for, and while the search engine is unavailable.',
    }),
  })
  .meta({ id: 'StorefrontCollectionProducts' });

export const StorefrontSearchResults = listOf(StorefrontProductSummary)
  .extend({
    total: z
      .int()
      .nonnegative()
      .meta({
        description: `How many products match, as the search engine estimates it; pages stop at ${String(SEARCH_RESULTS_MAX)}.`,
      }),
    facets: StorefrontFacets.nullable().meta({ description: '`null` unless asked for.' }),
  })
  .meta({ id: 'StorefrontSearchResults' });

export const StorefrontSearchSuggestions = z
  .object({
    products: z.array(StorefrontProductSummary).meta({ description: 'The most relevant first.' }),
    collections: z
      .array(z.object({ id: CollectionId, handle: z.string(), title: z.string() }))
      .meta({ description: 'Published collections whose title holds the words, by title.' }),
  })
  .meta({ id: 'StorefrontSearchSuggestions', description: 'What predictive search shows.' });

export const StorefrontThemeReference = z
  .object({
    id: ThemeInstanceId,
    slug: z.string(),
    major: z.int().nonnegative(),
    themeVersion: z.string(),
  })
  .meta({ id: 'StorefrontThemeReference', description: 'A theme of the store, by its instance.' });

export const StorefrontStore = z
  .object({
    id: StoreId,
    handle: z.string(),
    name: z.string(),
    status: z.enum(STORE_STATUSES).meta({
      description: 'A `suspended` or `closed` store answers 403 on every other route.',
    }),
    countryCode: z.string(),
    currencyCode: z.string(),
    defaultLocale: z.string(),
    timezone: z.string(),
    primaryDomain: z.string().meta({ description: 'The hostname the store is served at.' }),
    theme: StorefrontThemeReference.nullable().meta({ description: 'The published theme.' }),
    // Off by default, for answers a storefront kept from before the field was there.
    customerAccounts: z.boolean().default(false).meta({
      description: 'Whether shoppers can sign in to an account (Settings → Customer accounts).',
    }),
    checkout: StorefrontCheckoutSettings.default({
      phone: 'optional',
      company: 'hidden',
      orderNotes: false,
      marketingOptIn: false,
      termsRequired: false,
    }).meta({ description: 'What the checkout asks for (Settings → Checkout).' }),
    policies: z
      .array(PolicyTypeName)
      .default([])
      .meta({ description: 'The policies that have text, in the order to link to them.' }),
  })
  .meta({ id: 'StorefrontStore' });

/** The library images that image settings name, for the storefront to resolve them (storefront §3.1). */
const ThemeImages = z.array(StorefrontImage).meta({
  description:
    'The images of the library that its image settings name, each once; an image that is gone ' +
    'or not ready is left out, and the setting renders empty.',
});

export const StorefrontTheme = z
  .object({
    ...StorefrontThemeReference.shape,
    settings: z.record(z.string(), z.unknown()).meta({
      description: 'The global settings that differ from the theme’s defaults.',
    }),
    templates: z.array(TemplateKey).meta({ description: 'The templates and section groups.' }),
    draft: z.boolean().meta({ description: 'Whether a preview token asked for this theme.' }),
    images: ThemeImages,
  })
  .meta({ id: 'StorefrontTheme' });

export const StorefrontTemplate = z
  .object({
    themeId: ThemeInstanceId,
    key: TemplateKey,
    document: TemplateDocument,
    images: ThemeImages,
  })
  .meta({ id: 'StorefrontTemplate' });

/** A resource by its handle, or by its identifier: a handle never contains `_`. */
const Reference = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .meta({ description: 'The handle, case aside, or the identifier.' });

/** A comma-separated list of identifiers; the answer keeps their order. */
function idsParam(id: z.ZodString) {
  return z
    .string()
    .max(STOREFRONT_IDS_MAX * 64)
    .transform((value) => [...new Set(value.split(',').map((item) => item.trim()))])
    .pipe(z.array(id).max(STOREFRONT_IDS_MAX))
    .optional()
    .meta({
      description:
        `Comma-separated identifiers, at most ${String(STOREFRONT_IDS_MAX)}: exactly these, in ` +
        'this order, on one page, without those shoppers cannot see. The other parameters are ' +
        'then ignored.',
    });
}

/** A filter that may be repeated (`vendor=a&vendor=b`): any of its values matches. */
const anyOf = (what: string) =>
  z
    .union([z.string(), z.array(z.string()).max(FILTER_VALUES_MAX)])
    .transform((value) => [...new Set([value].flat().map((item) => item.trim()))])
    .pipe(z.array(z.string().min(1).max(FILTER_VALUE_MAX_LENGTH)))
    .optional()
    .meta({ description: `${what} Repeat it for any of several values.` });

/** Written in `@sb/core`, which the API's search domain reads too. */
export { optionFilterValue, parseOptionFilterValue } from '@sb/core';

const optionFilter = z
  .union([z.string(), z.array(z.string()).max(FILTER_VALUES_MAX)])
  .transform((value) => [...new Set([value].flat())])
  .pipe(
    z.array(
      z
        .string()
        .max(FILTER_VALUE_MAX_LENGTH * 2 + 1)
        .transform((text, context) => {
          const pair = parseOptionFilterValue(text);
          if (pair !== null) return pair;
          context.addIssue({ code: 'custom', message: 'Expected `Name:Value`.' });
          return z.NEVER;
        }),
    ),
  )
  .optional()
  .meta({
    description:
      'An option’s value, `Name:Value`, the name’s `\\` and `:` escaped with `\\`; case aside. ' +
      'Repeat it: any value of one option matches, and every option named must match.',
  });

/** The filters shoppers choose among, on a collection and on search results. */
const productFilters = {
  available: z.stringbool().optional().meta({
    description: '`true`: products that can be bought; `false`: the others.',
  }),
  vendor: anyOf('This vendor, case aside.'),
  productType: anyOf('This product type, case aside.'),
  tag: anyOf('Products with this tag.'),
  option: optionFilter,
  ...rangeFilter('price', z.coerce.number().int().min(0).max(AMOUNT_MAX)),
  facets: z.stringbool().default(false).meta({ description: 'Whether to answer `facets`.' }),
};

/** The words searched for. */
const searchWords = z.string().trim().min(1).max(SEARCH_MAX_LENGTH);

/** Of every route: no credential or a wrong one; a store out of service; nothing there. */
const refusals = { 401: Problem, 403: Problem, 404: Problem };

const PRODUCTS_PATH = '/storefront/v1/products';
const COLLECTIONS_PATH = '/storefront/v1/collections';

export const getStorefrontStore = defineRoute({
  operationId: 'getStorefrontStore',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/store',
  summary: 'Get the store',
  description:
    'The public profile of the store of the credential, whatever its status. A host no store is ' +
    'served at answers 404.',
  tags,
  cacheable: true,
  responses: { 200: StorefrontStore, ...refusals },
});

export const getStorefrontTheme = defineRoute({
  operationId: 'getStorefrontTheme',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/theme',
  summary: 'Get the theme',
  description:
    'The published theme with its settings, or with `X-Preview-Token` the draft it names, ' +
    'unpublished changes included.',
  tags: themeTags,
  cacheable: true,
  responses: { 200: StorefrontTheme, ...refusals },
});

export const getStorefrontTemplate = defineRoute({
  operationId: 'getStorefrontTemplate',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/theme/templates/{key}',
  summary: 'Get a template of the theme',
  description: 'Of the published theme, or of the draft `X-Preview-Token` names.',
  tags: themeTags,
  cacheable: true,
  params: z.object({ key: TemplateKey }),
  responses: { 200: StorefrontTemplate, ...refusals },
});

export const listStorefrontProducts = defineRoute({
  operationId: 'listStorefrontProducts',
  surface: 'storefront',
  method: 'GET',
  path: PRODUCTS_PATH,
  summary: 'List products',
  description: 'Active products only.',
  tags: catalogTags,
  cacheable: true,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['createdAt', 'title'], '-createdAt'),
    ids: idsParam(ProductId),
  }),
  responses: { 200: StorefrontProductList, ...refusals, 422: Problem },
});

export const getStorefrontProduct = defineRoute({
  operationId: 'getStorefrontProduct',
  surface: 'storefront',
  method: 'GET',
  path: `${PRODUCTS_PATH}/{productHandle}`,
  summary: 'Get a product',
  description: 'A product that is not active answers 404.',
  tags: catalogTags,
  cacheable: true,
  params: z.object({ productHandle: Reference }),
  responses: { 200: StorefrontProduct, ...refusals },
});

export const listStorefrontRecommendations = defineRoute({
  operationId: 'listStorefrontRecommendations',
  surface: 'storefront',
  method: 'GET',
  path: `${PRODUCTS_PATH}/{productHandle}/recommendations`,
  summary: 'List products related to a product',
  description:
    'Active products that share collections, a product type or a vendor with it, the closest ' +
    'first and the newest among equals.',
  tags: catalogTags,
  cacheable: true,
  params: z.object({ productHandle: Reference }),
  query: z.object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(RECOMMENDATIONS_MAX)
      .default(4)
      .meta({ description: `At most ${String(RECOMMENDATIONS_MAX)}.` }),
  }),
  responses: { 200: StorefrontRecommendations, ...refusals, 422: Problem },
});

export const listStorefrontCollections = defineRoute({
  operationId: 'listStorefrontCollections',
  surface: 'storefront',
  method: 'GET',
  path: COLLECTIONS_PATH,
  summary: 'List collections',
  description: 'Published collections only.',
  tags: catalogTags,
  cacheable: true,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['title', 'createdAt'], 'title'),
    ids: idsParam(CollectionId),
  }),
  responses: { 200: StorefrontCollectionList, ...refusals, 422: Problem },
});

export const getStorefrontCollection = defineRoute({
  operationId: 'getStorefrontCollection',
  surface: 'storefront',
  method: 'GET',
  path: `${COLLECTIONS_PATH}/{collectionHandle}`,
  summary: 'Get a collection',
  description: 'A collection that is not published answers 404.',
  tags: catalogTags,
  cacheable: true,
  params: z.object({ collectionHandle: Reference }),
  responses: { 200: StorefrontCollection, ...refusals },
});

/** The sorts a shopper may choose; without one, the collection's own order. */
export const COLLECTION_PRODUCT_SORTS = [
  'title',
  '-title',
  'price',
  '-price',
  'createdAt',
  '-createdAt',
] as const;

export const listStorefrontCollectionProducts = defineRoute({
  operationId: 'listStorefrontCollectionProducts',
  surface: 'storefront',
  method: 'GET',
  path: `${COLLECTIONS_PATH}/{collectionHandle}/products`,
  summary: 'List the products of a collection',
  description:
    'Its active products. Filters combine, and any value of a repeated filter matches. Filtered ' +
    'pages come from the search engine, seconds behind the catalog, and answer 503 while it is ' +
    'unavailable; pages without filters never need it.',
  tags: catalogTags,
  cacheable: true,
  params: z.object({ collectionHandle: Reference }),
  query: z.object({
    ...pageQuery,
    sort: z.enum(COLLECTION_PRODUCT_SORTS).optional().meta({
      description: '`field` ascending, `-field` descending. Default: the collection’s own order.',
    }),
    ...productFilters,
  }),
  responses: { 200: StorefrontCollectionProducts, ...refusals, 422: Problem, 503: Problem },
});

export const searchStorefrontProducts = defineRoute({
  operationId: 'searchStorefrontProducts',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/search',
  summary: 'Search products',
  description:
    'Active products whose title, vendor, product type, tags or option values hold the words, ' +
    'typing mistakes forgiven, the most relevant first; with the filters of a collection. ' +
    `Results come from the search engine, seconds behind the catalog, and stop at ${String(SEARCH_RESULTS_MAX)}; ` +
    'while the engine is unavailable the route answers 503.',
  tags: searchTags,
  cacheable: true,
  query: z.object({
    q: searchWords.meta({ description: 'The words searched for.' }),
    ...pageQuery,
    sort: z.enum(COLLECTION_PRODUCT_SORTS).optional().meta({
      description: '`field` ascending, `-field` descending. Default: the most relevant first.',
    }),
    ...productFilters,
  }),
  responses: { 200: StorefrontSearchResults, ...refusals, 422: Problem, 503: Problem },
});

export const suggestStorefrontSearch = defineRoute({
  operationId: 'suggestStorefrontSearch',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/search/suggest',
  summary: 'Suggest while a shopper types',
  description:
    'Predictive search: the most relevant active products for the words, the last of them ' +
    'taken as the start of a word, and the published collections whose title holds them. ' +
    'Answers 503 while the search engine is unavailable.',
  tags: searchTags,
  cacheable: true,
  query: z.object({
    q: searchWords.meta({ description: 'What the shopper has typed so far.' }),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(SUGGESTIONS_MAX)
      .default(4)
      .meta({ description: `Of each kind, at most ${String(SUGGESTIONS_MAX)}.` }),
  }),
  responses: { 200: StorefrontSearchSuggestions, ...refusals, 422: Problem, 503: Problem },
});

export const getStorefrontMenu = defineRoute({
  operationId: 'getStorefrontMenu',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/menus/{menuHandle}',
  summary: 'Get a menu',
  description:
    'A menu by its handle, such as `main-menu`, or its identifier, with every link resolved to ' +
    'where it goes.',
  tags: ['Navigation'],
  cacheable: true,
  params: z.object({ menuHandle: Reference }),
  responses: { 200: StorefrontMenu, ...refusals },
});

/** How many addresses one page of a sitemap's entries holds (P3.8.3). */
export const SITEMAP_PAGE_SIZE = 5_000;

/** The resources a store's sitemaps list. */
export const SITEMAP_RESOURCES = ['products', 'collections'] as const;

export const StorefrontSitemap = z
  .object({
    products: z.int().nonnegative().meta({ description: 'How many active products there are.' }),
    collections: z
      .int()
      .nonnegative()
      .meta({ description: 'How many published collections there are.' }),
  })
  .meta({
    id: 'StorefrontSitemap',
    description: `How many addresses each sitemap lists, in pages of ${String(SITEMAP_PAGE_SIZE)}.`,
  });

export const StorefrontSitemapEntries = z
  .object({
    data: z.array(
      z.object({
        handle: z.string(),
        updatedAt: Timestamp,
      }),
    ),
  })
  .meta({ id: 'StorefrontSitemapEntries' });

export const getStorefrontSitemap = defineRoute({
  operationId: 'getStorefrontSitemap',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/sitemap',
  summary: 'Count what the sitemaps list',
  description: 'How many active products and published collections the store has.',
  tags: catalogTags,
  cacheable: true,
  responses: { 200: StorefrontSitemap, ...refusals },
});

export const listStorefrontSitemapEntries = defineRoute({
  operationId: 'listStorefrontSitemapEntries',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/sitemap/{resource}',
  summary: 'List a page of a sitemap',
  description:
    `The handles of active products or published collections, ${String(SITEMAP_PAGE_SIZE)} a ` +
    'page, in an order that stays put as they change; a page past the last is empty.',
  tags: catalogTags,
  cacheable: true,
  params: z.object({ resource: z.enum(SITEMAP_RESOURCES) }),
  query: z.object({
    page: z.coerce.number().int().min(1).max(10_000).default(1).meta({ description: 'From 1.' }),
  }),
  responses: { 200: StorefrontSitemapEntries, ...refusals, 422: Problem },
});

export const getStorefrontPolicy = defineRoute({
  operationId: 'getStorefrontPolicy',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/policies/{policyType}',
  summary: 'Get a policy',
  description: '404 while the store has not written it; `GET /store` lists those it has.',
  tags: ['Policies'],
  cacheable: true,
  params: z.object({ policyType: PolicyTypeName }),
  responses: { 200: StorefrontPolicy, ...refusals },
});

export const STOREFRONT_ROUTES = Object.freeze([
  getStorefrontStore,
  getStorefrontTheme,
  getStorefrontTemplate,
  listStorefrontProducts,
  getStorefrontProduct,
  listStorefrontRecommendations,
  listStorefrontCollections,
  getStorefrontCollection,
  listStorefrontCollectionProducts,
  searchStorefrontProducts,
  suggestStorefrontSearch,
  getStorefrontMenu,
  getStorefrontPolicy,
  getStorefrontSitemap,
  listStorefrontSitemapEntries,
] as const);
