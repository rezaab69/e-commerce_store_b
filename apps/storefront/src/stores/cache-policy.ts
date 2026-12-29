// The cache policy of a store's pages at the CDN (storefront §8; system architecture §9; P3.9.4),
// which the proxy sends with every live page. Public pages are kept at the CDN under the store's
// tag, which the invalidation worker purges on every change of the store, and served stale for a
// moment while the CDN asks again; search and filtered views only briefly; private pages never.
// The CDN's key is the host, the path and the query: two stores never share an entry. Drafts send
// `private, no-store` from the proxy itself (storefront §11).
import { cacheTags } from '@sb/contracts';

import { matchRoute, pathSegments } from '@sb/theme-sdk/runtime';

export type PageCacheClass = 'public' | 'public-short' | 'private';

export const PAGE_CACHE_CONTROL: Readonly<Record<PageCacheClass, string>> = Object.freeze({
  // The CDN keeps a public page for five minutes past its last purge, then serves it for a minute
  // more while it asks again. Browsers ask every time: only the CDN is purged.
  public: 'public, max-age=0, s-maxage=300, stale-while-revalidate=60',
  'public-short': 'public, max-age=0, s-maxage=30, stale-while-revalidate=30',
  private: 'private, no-store',
});

/** The suggestions of predictive search (P3.7.5): short-lived, like the search page. */
const SUGGEST_PATH = '/search/suggest';
/** Where shoppers' browsers send Core Web Vitals (P3.10.5): an answer to keep nowhere. */
const WEB_VITALS_PATH = '/web-vitals';

/** The cache class of a live page at `pathname` with `query` (the preview token removed). */
export function pageCacheClassOf(pathname: string, query: URLSearchParams): PageCacheClass {
  if (pathname === SUGGEST_PATH) return 'public-short';
  if (pathname === WEB_VITALS_PATH) return 'private';
  const segments = pathSegments(pathname);
  // An address that names nothing is the store's 404 page, which is public.
  if (segments === null) return 'public';
  const route = matchRoute(segments);
  if (route.kind === 'not-found') return 'public';
  // A collection sorted, filtered or paged is a short-lived view of it (P3-WP7).
  if (route.cacheClass === 'public' && route.readsQuery && query.size > 0) return 'public-short';
  return route.cacheClass;
}

/** The headers of a live page of the store `storeId` in `cacheClass`. */
export function pageCacheHeaders(
  cacheClass: PageCacheClass,
  storeId: string,
): Record<string, string> {
  return cacheClass === 'private'
    ? { 'cache-control': PAGE_CACHE_CONTROL.private }
    : { 'cache-control': PAGE_CACHE_CONTROL[cacheClass], 'cache-tag': cacheTags.store(storeId) };
}
