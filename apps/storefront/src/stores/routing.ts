// What the proxy does with a request once its store is known (storefront §6 steps 1 and 2, §11;
// P3.4.1, P3.4.5, P3.4.6): the platform's own page for a host without a store, a store out of
// service or one without a theme; a redirect to the store's primary domain; or the store's pages,
// live or as the draft a preview token names. Pure, so every case is tested here.
import { PREVIEW_PARAMETER } from '@sb/theme-sdk/runtime';

import { sitemapFileAt } from '../render/sitemaps.ts';
import { type PageCacheClass, pageCacheClassOf } from './cache-policy.ts';
import type { StoreProfile } from './host.ts';

/** The platform's pages, which no theme renders. */
export type PlatformPage = 'not-found' | 'suspended' | 'closed' | 'not-ready' | 'unreachable';

export const PLATFORM_PAGE_STATUS: Readonly<Record<PlatformPage, number>> = Object.freeze({
  'not-found': 404,
  // Suspension is meant to end: search engines keep the pages.
  suspended: 503,
  // The owner closed the store: it is gone, though it may be reopened within 30 days.
  closed: 410,
  // A store without a published theme, for a moment after provisioning.
  'not-ready': 503,
  // The API did not answer, and nothing is known of the host.
  unreachable: 503,
});

export type RoutingDecision =
  | {
      readonly kind: 'platform';
      readonly page: PlatformPage;
      /** The store's language, for its own pages; the platform's otherwise. */
      readonly locale: string | null;
    }
  | { readonly kind: 'redirect'; readonly location: string }
  | {
      readonly kind: 'live';
      readonly rewrite: string;
      /** How the CDN may keep the page (storefront §8). */
      readonly cacheClass: PageCacheClass;
    }
  | { readonly kind: 'draft'; readonly rewrite: string };

/** The parts of the request's address the decision reads. */
export interface RequestAddress {
  /** `http:` or `https:`, as the request arrived. */
  readonly protocol: string;
  /** Empty for the scheme's default port. */
  readonly port: string;
  /** Normalized by Next.js, starting with `/`. */
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
}

/** The internal route trees of store pages (`src/app/live`, `src/app/draft`). */
const LIVE_ROOT = '/live';
const DRAFT_ROOT = '/draft';
/** The routes of what a store tells crawlers (`src/app/seo`); live data whatever the address asks. */
const SEO_ROOT = '/seo';

/** The route of `robots.txt` or a sitemap at `pathname`, under the store's segment; else `null`. */
function crawlerRoute(pathname: string): string | null {
  if (pathname === '/robots.txt') return '/robots';
  if (pathname === '/sitemap.xml') return '/sitemap';
  const file = sitemapFileAt(pathname);
  if (file === null) return null;
  return file.kind === 'pages'
    ? '/sitemap/pages'
    : `/sitemap/${file.resource}/${String(file.page)}`;
}

function queryOf(searchParams: URLSearchParams): string {
  const query = searchParams.toString();
  return query === '' ? '' : `?${query}`;
}

/**
 * - `store` is `undefined` when the API did not answer, `null` when no store is at the host.
 * - The preview token is not checked here: the API checks it, and the draft pages say when it is
 *   invalid or has expired.
 */
export function decideRoute(
  hostname: string | null,
  store: StoreProfile | null | undefined,
  address: RequestAddress,
): RoutingDecision {
  if (hostname === null || store === null) {
    return { kind: 'platform', page: 'not-found', locale: null };
  }
  if (store === undefined) return { kind: 'platform', page: 'unreachable', locale: null };
  const { pathname, searchParams } = address;
  if (hostname !== store.primaryDomain) {
    const port = address.port === '' ? '' : `:${address.port}`;
    return {
      kind: 'redirect',
      location: `${address.protocol}//${store.primaryDomain}${port}${pathname}${queryOf(searchParams)}`,
    };
  }
  const locale = store.defaultLocale;
  if (store.status === 'suspended' || store.status === 'closed') {
    return { kind: 'platform', page: store.status, locale };
  }
  if (store.theme === null) return { kind: 'platform', page: 'not-ready', locale };

  const storeSegment = encodeURIComponent(store.id);
  const crawler = crawlerRoute(pathname);
  if (crawler !== null) {
    return { kind: 'live', rewrite: `${SEO_ROOT}/${storeSegment}${crawler}`, cacheClass: 'public' };
  }

  const query = new URLSearchParams(searchParams);
  const token = query.get(PREVIEW_PARAMETER);
  query.delete(PREVIEW_PARAMETER);
  // The home page is the route tree's own root, without a trailing slash.
  const rest = `${pathname === '/' ? '' : pathname}${queryOf(query)}`;
  if (token === null || token === '') {
    return {
      kind: 'live',
      rewrite: `${LIVE_ROOT}/${storeSegment}${rest}`,
      cacheClass: pageCacheClassOf(pathname, query),
    };
  }
  return {
    kind: 'draft',
    rewrite: `${DRAFT_ROOT}/${storeSegment}/${encodeURIComponent(token)}${rest}`,
  };
}

/** The theme playground's route tree (`src/app/playground`, storefront §16). */
const PLAYGROUND_ROOT = '/playground';

/**
 * Whether a request is for the theme playground: on the stores domain itself, never on a store's
 * host, and only where it is enabled (development and test).
 */
export function isPlaygroundRequest(
  hostname: string | null,
  pathname: string,
  { enabled, storesDomain }: { readonly enabled: boolean; readonly storesDomain: string },
): boolean {
  return (
    enabled &&
    hostname === storesDomain &&
    (pathname === PLAYGROUND_ROOT || pathname.startsWith(`${PLAYGROUND_ROOT}/`))
  );
}
