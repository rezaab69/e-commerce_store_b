// The `storefront` data client (storefront §3.2, §7, §8): the only way a loader reads data. The
// runtime builds the client over the Storefront API (`createStorefrontClient`) and wraps it with
// `tagStorefrontClient`, so every call records the cache tags of what it returned and a change to
// any of them invalidates the page.
import { type CacheTag, cacheTags, type PolicyType } from '@sb/contracts';

import type {
  ProductListing,
  StorefrontArticle,
  StorefrontArticleSummary,
  StorefrontBlog,
  StorefrontCollection,
  StorefrontFacets,
  StorefrontMenu,
  StorefrontPage,
  StorefrontPolicy,
  StorefrontProduct,
  StorefrontProductSummary,
  StorefrontRating,
  StorefrontReview,
} from './types.ts';

/** A resource by identifier, or by handle as a route names it. */
export type Reference = { readonly id: string } | { readonly handle: string };

export interface ListOptions {
  /** At most this many; the API's maximum page size applies (NFR-SCAL-06). */
  readonly limit?: number;
}

export interface ListingOptions extends ListOptions {
  /** Whether to count what the products can be filtered by. */
  readonly facets?: boolean;
}

/** A page of a collection's products, or of search results. */
export interface ListingPage {
  readonly products: readonly StorefrontProductSummary[];
  /** `null` unless asked for, and while they cannot be counted. */
  readonly facets: StorefrontFacets | null;
  /** The cursor of the next page; `null` on the last. */
  readonly nextCursor: string | null;
}

export interface CollectionListing extends ListingPage {
  /**
   * The filters asked for could not be applied for a moment (the search engine is unavailable):
   * the page shows the collection without them, from its first page.
   */
  readonly filtersUnavailable: boolean;
}

export interface ProductReviews {
  /** Of every review the store shows; `null` without one. */
  readonly rating: StorefrontRating | null;
  readonly reviews: readonly StorefrontReview[];
}

export type SearchResults =
  | (ListingPage & {
      readonly status: 'found';
      /** How many products match, as the search engine estimates it. */
      readonly total: number;
    })
  /** Search is unavailable for a moment: the page says so, and offers to try again. */
  | { readonly status: 'unavailable' };

interface PageReference {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
}

export interface ArticleOptions extends ListOptions {
  /** Only articles with this tag, case aside. */
  readonly tag?: string;
  /** Where the page starts, as `nextCursor` answered it. */
  readonly cursor?: string;
}

export interface ArticlePage {
  readonly articles: readonly StorefrontArticleSummary[];
  /** The cursor of the next page; `null` on the last. */
  readonly nextCursor: string | null;
}

/** What loaders read, typed; every call is cached and tagged by the runtime. */
export interface StorefrontClient {
  readonly products: {
    get(reference: Reference): Promise<StorefrontProduct | null>;
    /** Active products by identifier, in the order given; missing ones are left out. */
    list(ids: readonly string[]): Promise<readonly StorefrontProductSummary[]>;
    recommendations(
      productId: string,
      options?: ListOptions,
    ): Promise<readonly StorefrontProductSummary[]>;
    /** What shoppers wrote about a product, the newest first (CAT-011). */
    reviews(productId: string, options?: ListOptions): Promise<ProductReviews>;
  };
  readonly collections: {
    get(reference: Reference): Promise<StorefrontCollection | null>;
    /** Collections by identifier, in the order given; missing ones are left out. */
    list(ids: readonly string[]): Promise<readonly StorefrontCollection[]>;
    /** The store's published collections by title, the first `limit` of them. */
    all(options?: ListOptions): Promise<readonly StorefrontCollection[]>;
    products(
      collectionId: string,
      options?: ListOptions,
    ): Promise<readonly StorefrontProductSummary[]>;
    /**
     * A page of the collection's products as a shopper filtered, sorted and paged them
     * (`readListing`); `null` when the collection is not shown.
     */
    listing(
      collectionId: string,
      listing: ProductListing,
      options?: ListingOptions,
    ): Promise<CollectionListing | null>;
  };
  readonly search: {
    /** The active products that hold the words, typing mistakes forgiven, as `listing` asks. */
    products(q: string, listing: ProductListing, options?: ListingOptions): Promise<SearchResults>;
  };
  readonly menus: {
    get(reference: Reference): Promise<StorefrontMenu | null>;
  };
  readonly pages: {
    get(reference: Reference): Promise<StorefrontPage | null>;
    /** Those of `ids` that shoppers can see, for links to them. */
    list(ids: readonly string[]): Promise<readonly PageReference[]>;
  };
  readonly blogs: {
    get(reference: Reference): Promise<StorefrontBlog | null>;
    /** Every blog of the store, by title. */
    all(): Promise<readonly StorefrontBlog[]>;
    /** A page of a blog's published articles, the newest first; `null` for no such blog. */
    articles(blog: Reference, options?: ArticleOptions): Promise<ArticlePage | null>;
    article(blog: Reference, reference: Reference): Promise<StorefrontArticle | null>;
  };
  readonly policies: {
    /** `null` while the store has not written it (`currentStore().policies` lists those it has). */
    get(type: PolicyType): Promise<StorefrontPolicy | null>;
  };
}

function byId(reference: Reference): string | null {
  return 'id' in reference ? reference.id : null;
}

/**
 * Wraps a data client so that each call reports, through `record`, the cache tags of the resources
 * it returned: a product, a collection, a menu or a page by its identifier, and every product of a
 * list. A lookup that found nothing is tagged with the identifier it asked for, if it had one, so
 * the page is rendered again when that resource appears; a handle that found nothing depends only
 * on the store, whose tag every page carries.
 */
export function tagStorefrontClient(
  client: StorefrontClient,
  record: (tags: readonly CacheTag[]) => void,
): StorefrontClient {
  const products = (items: readonly { readonly id: string }[]) =>
    items.map(({ id }) => cacheTags.product(id));
  const found = <T extends { readonly id: string }>(
    value: T | null,
    reference: Reference,
    tag: (id: string) => CacheTag,
  ): T | null => {
    const id = value?.id ?? byId(reference);
    if (id !== null) record([tag(id)]);
    return value;
  };

  return Object.freeze({
    products: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.products.get(reference), reference, cacheTags.product),
      list: async (ids: readonly string[]) => {
        const items = await client.products.list(ids);
        // A product left out because it is missing or inactive must render once it is back.
        record(ids.map((id) => cacheTags.product(id)));
        return items;
      },
      recommendations: async (productId: string, options?: ListOptions) => {
        const items = await client.products.recommendations(productId, options);
        record([cacheTags.product(productId), ...products(items)]);
        return items;
      },
      reviews: async (productId: string, options?: ListOptions) => {
        const found = await client.products.reviews(productId, options);
        record([cacheTags.product(productId)]);
        return found;
      },
    }),
    collections: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.collections.get(reference), reference, cacheTags.collection),
      list: async (ids: readonly string[]) => {
        const items = await client.collections.list(ids);
        record(ids.map((id) => cacheTags.collection(id)));
        return items;
      },
      // A collection published later appears when the store's tag is revalidated, as every page
      // carries it (storefront §8).
      all: async (options?: ListOptions) => {
        const items = await client.collections.all(options);
        record(items.map(({ id }) => cacheTags.collection(id)));
        return items;
      },
      products: async (collectionId: string, options?: ListOptions) => {
        const items = await client.collections.products(collectionId, options);
        record([cacheTags.collection(collectionId), ...products(items)]);
        return items;
      },
      listing: async (collectionId: string, listing: ProductListing, options?: ListingOptions) => {
        const page = await client.collections.listing(collectionId, listing, options);
        record([cacheTags.collection(collectionId), ...products(page?.products ?? [])]);
        return page;
      },
    }),
    // A product that starts to match is not covered by any tag: results are short-lived pages
    // (storefront §8), and their products' tags cover changes to what they show.
    search: Object.freeze({
      products: async (q: string, listing: ProductListing, options?: ListingOptions) => {
        const results = await client.search.products(q, listing, options);
        if (results.status === 'found') record(products(results.products));
        return results;
      },
    }),
    menus: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.menus.get(reference), reference, cacheTags.menu),
    }),
    pages: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.pages.get(reference), reference, cacheTags.page),
      list: async (ids: readonly string[]) => {
        const items = await client.pages.list(ids);
        record(ids.map((id) => cacheTags.page(id)));
        return items;
      },
    }),
    blogs: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.blogs.get(reference), reference, cacheTags.blog),
      all: async () => {
        const items = await client.blogs.all();
        record(items.map(({ id }) => cacheTags.blog(id)));
        return items;
      },
      articles: async (blog: Reference, options?: ArticleOptions) => {
        const page = await client.blogs.articles(blog, options);
        const ids = [byId(blog), ...(page?.articles ?? []).map((article) => article.blog.id)];
        record([...new Set(ids)].flatMap((id) => (id === null ? [] : [cacheTags.blog(id)])));
        return page;
      },
      article: async (blog: Reference, reference: Reference) => {
        const article = await client.blogs.article(blog, reference);
        if (article !== null) {
          record([cacheTags.article(article.id), cacheTags.blog(article.blog.id)]);
        }
        return article;
      },
    }),
    // A policy changes rarely, and then with the store's tag, which every page carries.
    policies: client.policies,
  });
}
