// The `storefront` data client (storefront §3.2, §7, §8): the only way a loader reads data. The
// runtime builds the client over the Storefront API (P3-WP3, P3-WP4) and wraps it with
// `tagStorefrontClient`, so every call records the cache tags of what it returned and a change to
// any of them invalidates the page.
import type {
  StorefrontCollection,
  StorefrontMenu,
  StorefrontPage,
  StorefrontProduct,
  StorefrontProductSummary,
} from './types.ts';

/** A resource by identifier, or by handle as a route names it. */
export type Reference = { readonly id: string } | { readonly handle: string };

export interface ListOptions {
  /** At most this many; the API's maximum page size applies (NFR-SCAL-06). */
  readonly limit?: number;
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
  };
  readonly collections: {
    get(reference: Reference): Promise<StorefrontCollection | null>;
    /** Collections by identifier, in the order given; missing ones are left out. */
    list(ids: readonly string[]): Promise<readonly StorefrontCollection[]>;
    products(
      collectionId: string,
      options?: ListOptions,
    ): Promise<readonly StorefrontProductSummary[]>;
  };
  readonly menus: {
    get(reference: Reference): Promise<StorefrontMenu | null>;
  };
  readonly pages: {
    get(reference: Reference): Promise<StorefrontPage | null>;
  };
}

/** A cache tag (storefront §8): what a cached response or page depends on. */
export type CacheTag =
  | `store:${string}`
  | `theme:${string}`
  | `product:${string}`
  | `collection:${string}`
  | `menu:${string}`
  | `page:${string}`
  | `article:${string}`;

export const cacheTags = Object.freeze({
  store: (id: string): CacheTag => `store:${id}`,
  theme: (instanceId: string): CacheTag => `theme:${instanceId}`,
  product: (id: string): CacheTag => `product:${id}`,
  collection: (id: string): CacheTag => `collection:${id}`,
  menu: (id: string): CacheTag => `menu:${id}`,
  page: (id: string): CacheTag => `page:${id}`,
  article: (id: string): CacheTag => `article:${id}`,
});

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
    }),
    collections: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.collections.get(reference), reference, cacheTags.collection),
      list: async (ids: readonly string[]) => {
        const items = await client.collections.list(ids);
        record(ids.map((id) => cacheTags.collection(id)));
        return items;
      },
      products: async (collectionId: string, options?: ListOptions) => {
        const items = await client.collections.products(collectionId, options);
        record([cacheTags.collection(collectionId), ...products(items)]);
        return items;
      },
    }),
    menus: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.menus.get(reference), reference, cacheTags.menu),
    }),
    pages: Object.freeze({
      get: async (reference: Reference) =>
        found(await client.pages.get(reference), reference, cacheTags.page),
    }),
  });
}
