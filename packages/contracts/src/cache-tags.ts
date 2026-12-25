// Cache tags (storefront §8): what a Storefront API response, and the page made from it, depends on.
// The API sends them in `X-Cache-Tags`, the storefront stores them with what it caches, and a
// domain event about a resource drops everything that carries its tag.

/** `<kind>:<identifier>`, the identifier as the API shows it (a TypeID). */
export type CacheTag =
  | `store:${string}`
  | `theme:${string}`
  | `product:${string}`
  | `collection:${string}`
  | `menu:${string}`
  | `page:${string}`
  | `blog:${string}`
  | `article:${string}`
  | `redirects:${string}`
  | `host:${string}`;

export const cacheTags = Object.freeze({
  store: (id: string): CacheTag => `store:${id}`,
  theme: (instanceId: string): CacheTag => `theme:${instanceId}`,
  product: (id: string): CacheTag => `product:${id}`,
  collection: (id: string): CacheTag => `collection:${id}`,
  menu: (id: string): CacheTag => `menu:${id}`,
  page: (id: string): CacheTag => `page:${id}`,
  blog: (id: string): CacheTag => `blog:${id}`,
  article: (id: string): CacheTag => `article:${id}`,
  /** Every answer about a store's redirects, also that an address has none. */
  redirects: (storeId: string): CacheTag => `redirects:${storeId}`,
  /** Which store is at a hostname, also that none is (P5.7.5). */
  host: (hostname: string): CacheTag => `host:${hostname}`,
});
