// The `storefront` client over the Storefront API (storefront §3.2, §7): what a loader's calls ask
// the API for. The caller makes the typed API client, with the address, the credential and the
// caching of its requests, and wraps the result in `tagStorefrontClient`.
import { type ApiClient, ApiError } from '@sb/api-client';
import type { PolicyType, THEME_DATA_ROUTES } from '@sb/contracts';

import type {
  ArticleOptions,
  ArticlePage,
  CollectionListing,
  ListingOptions,
  Reference,
  SearchResults,
  StorefrontClient,
} from '../data/client.ts';
import { apiQueryOf, hasFilters, type ProductListing, withoutFilters } from '../data/listing.ts';
import type { Shown } from '../data/types.ts';

export type StorefrontApi = ApiClient<typeof THEME_DATA_ROUTES>;

/**
 * Gives an answer the types themes know. Nothing changes at run time: the API client checked the
 * answer against its contract, and the API sanitizes descriptions when they are written.
 */
function shown<T>(answer: T): Shown<T> {
  return answer as Shown<T>;
}

/** `null` where the API finds nothing, as for a product that is not on sale. */
async function orNull<T>(answer: Promise<T>): Promise<Shown<T> | null> {
  try {
    return shown(await answer);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** The route's parameter: the API takes an identifier where it takes a handle. */
function keyOf(reference: Reference): string {
  return 'id' in reference ? reference.id : reference.handle;
}

function failedWith(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** The query of a page of products as a shopper chose it. */
function pageQuery(listing: ProductListing, { limit, facets = false }: ListingOptions) {
  return {
    ...apiQueryOf(listing),
    ...(limit === undefined ? {} : { limit }),
    ...(facets ? { facets: 'true' } : {}),
  };
}

/**
 * Asks with `listing`, and again from its first page when the API refuses its cursor: a cursor in
 * an old address belongs to an order the merchant has changed since, or to nothing at all.
 */
async function fromFirstPageIfStale<T>(
  listing: ProductListing,
  ask: (listing: ProductListing) => Promise<T>,
): Promise<T> {
  try {
    return await ask(listing);
  } catch (error) {
    if (listing.cursor === null || !failedWith(error, 422)) throw error;
    return ask({ ...listing, cursor: null });
  }
}

/**
 * A collection's products as a shopper filtered them; while the search engine is unavailable the
 * API refuses filters (503), and the page shows the collection without them, from the database
 * (system architecture §11).
 */
async function collectionListing(
  api: StorefrontApi,
  collectionId: string,
  listing: ProductListing,
  options: ListingOptions,
): Promise<CollectionListing | null> {
  const ask = async (asked: ProductListing, facets: boolean) => {
    const answer = await orNull(
      api.listStorefrontCollectionProducts({
        params: { collectionHandle: collectionId },
        query: pageQuery(asked, { ...options, facets }),
      }),
    );
    return answer === null
      ? null
      : { products: answer.data, facets: answer.facets, nextCursor: answer.page.nextCursor };
  };
  try {
    const page = await fromFirstPageIfStale(listing, (asked) =>
      ask(asked, options.facets ?? false),
    );
    return page === null ? null : { ...page, filtersUnavailable: false };
  } catch (error) {
    if (!failedWith(error, 503) || !hasFilters(listing)) throw error;
    const page = await ask(withoutFilters(listing), false);
    return page === null ? null : { ...page, filtersUnavailable: true };
  }
}

async function searchResults(
  api: StorefrontApi,
  q: string,
  listing: ProductListing,
  options: ListingOptions,
): Promise<SearchResults> {
  try {
    const answer = await fromFirstPageIfStale(listing, (asked) =>
      api.searchStorefrontProducts({ query: { q, ...pageQuery(asked, options) } }),
    );
    return {
      status: 'found',
      products: shown(answer.data),
      facets: shown(answer.facets),
      nextCursor: answer.page.nextCursor,
      total: answer.total,
    };
  } catch (error) {
    if (failedWith(error, 503)) return { status: 'unavailable' };
    throw error;
  }
}

/** A blog's articles; a cursor the API refuses, as of an old address, starts from the first page. */
async function articlePage(
  api: StorefrontApi,
  blog: Reference,
  { cursor, ...options }: ArticleOptions,
): Promise<ArticlePage | null> {
  const ask = async (from: string | undefined) => {
    const answer = await orNull(
      api.listStorefrontArticles({
        params: { blogHandle: keyOf(blog) },
        query: { ...options, ...(from === undefined ? {} : { cursor: from }) },
      }),
    );
    return answer === null ? null : { articles: answer.data, nextCursor: answer.page.nextCursor };
  };
  try {
    return await ask(cursor);
  } catch (error) {
    if (cursor === undefined || !failedWith(error, 422)) throw error;
    return ask(undefined);
  }
}

/** Every call rejects with the API client's `ApiError` when the API cannot answer it. */
export function createStorefrontClient(api: StorefrontApi): StorefrontClient {
  return Object.freeze({
    products: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontProduct({ params: { productHandle: keyOf(reference) } })),
      list: async (ids: readonly string[]) =>
        ids.length === 0
          ? []
          : shown((await api.listStorefrontProducts({ query: { ids: ids.join(',') } })).data),
      recommendations: async (productId: string, options = {}) => {
        const answer = await orNull(
          api.listStorefrontRecommendations({
            params: { productHandle: productId },
            query: options,
          }),
        );
        return answer?.data ?? [];
      },
      reviews: async (productId: string, options = {}) => {
        const answer = await orNull(
          api.listStorefrontReviews({ params: { productHandle: productId }, query: options }),
        );
        return { rating: answer?.rating ?? null, reviews: answer?.data ?? [] };
      },
    }),
    collections: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontCollection({ params: { collectionHandle: keyOf(reference) } })),
      list: async (ids: readonly string[]) =>
        ids.length === 0
          ? []
          : shown((await api.listStorefrontCollections({ query: { ids: ids.join(',') } })).data),
      all: async (options = {}) =>
        shown((await api.listStorefrontCollections({ query: options })).data),
      products: async (collectionId: string, options = {}) => {
        const answer = await orNull(
          api.listStorefrontCollectionProducts({
            params: { collectionHandle: collectionId },
            query: options,
          }),
        );
        return answer?.data ?? [];
      },
      listing: (collectionId: string, listing: ProductListing, options: ListingOptions = {}) =>
        collectionListing(api, collectionId, listing, options),
    }),
    search: Object.freeze({
      products: (q: string, listing: ProductListing, options: ListingOptions = {}) =>
        searchResults(api, q, listing, options),
    }),
    menus: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontMenu({ params: { menuHandle: keyOf(reference) } })),
    }),
    pages: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontPage({ params: { pageHandle: keyOf(reference) } })),
      list: async (ids: readonly string[]) =>
        ids.length === 0
          ? []
          : (await api.listStorefrontPages({ query: { ids: ids.join(',') } })).data,
    }),
    blogs: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontBlog({ params: { blogHandle: keyOf(reference) } })),
      all: async () => shown((await api.listStorefrontBlogs()).data),
      articles: (blog: Reference, options: ArticleOptions = {}) => articlePage(api, blog, options),
      article: (blog: Reference, reference: Reference) =>
        orNull(
          api.getStorefrontArticle({
            params: { blogHandle: keyOf(blog), articleHandle: keyOf(reference) },
          }),
        ),
    }),
    policies: Object.freeze({
      get: (type: PolicyType) => orNull(api.getStorefrontPolicy({ params: { policyType: type } })),
    }),
  });
}
