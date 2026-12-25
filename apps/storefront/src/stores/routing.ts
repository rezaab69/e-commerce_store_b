// What the proxy does with a request once its store is known (storefront §6 steps 1 and 2, §11;
// P3.4.1, P3.4.5, P3.4.6): the platform's own page for a host without a store, a store out of
// service or one without a theme; a redirect to the store's primary domain; or the store's pages,
// live or as the draft a preview token names. Pure, so every case is tested here.
import {
  CART_PATHS,
  PREVIEW_PARAMETER,
  SHOPPER_FORM_PATHS,
  STORE_PASSWORD_FORM,
} from '@sb/theme-sdk/runtime';

import { matchRoute, type NamedResource, pathSegments } from '../render/routes.ts';
import { CONSENT_PATH, PIXELS_PATH, PURCHASE_PATH, VISIT_PATH } from '../tracking/paths.ts';
import { feedAt } from '../render/feed.ts';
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
  /** To or from the page that asks for the store's password (TEN-007): never remembered. */
  | { readonly kind: 'door'; readonly location: string }
  | {
      readonly kind: 'live';
      readonly rewrite: string;
      /** How the CDN may keep the page (storefront §8). */
      readonly cacheClass: PageCacheClass;
      readonly page: LivePage;
    }
  /** A first-party page of one shopper, whose route sends every header itself (`src/shopper`). */
  | { readonly kind: 'shopper-page'; readonly rewrite: string }
  | { readonly kind: 'draft'; readonly rewrite: string };

/**
 * What a live page needs before it is rendered (NFR-COMP-02). Next.js renders a page that throws
 * `notFound()` as an error shell drawn by JavaScript, but keeps a status the proxy sets on a rewrite:
 * so a page that does not exist is found here, and rewritten to the route of the theme's 404
 * template (`src/app/live/[store]/missing`) with status 404.
 * - `served`: rendered as it is; no route, an endpoint of the runtime, or a crawler's file.
 * - `missing`: no route serves the path.
 * - `resource`: served if shoppers can see the resource the route names, else `missing`.
 */
export type LivePage =
  | { readonly kind: 'served' }
  | { readonly kind: 'missing'; readonly rewrite: string }
  | { readonly kind: 'resource'; readonly resource: NamedResource; readonly missing: string };

/** The parts of the request's address the decision reads. */
export interface RequestAddress {
  /** `http:` or `https:`, as the request arrived. */
  readonly protocol: string;
  /** Empty for the scheme's default port. */
  readonly port: string;
  /** Normalized by Next.js, starting with `/`. */
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  /** Whether the visitor holds the key of a store that asks for a password. */
  readonly opens: (accessKey: string) => boolean;
}

/** The internal route trees of store pages (`src/app/live`, `src/app/draft`). */
const LIVE_ROOT = '/live';
const DRAFT_ROOT = '/draft';
/** The routes of what a store tells crawlers (`src/app/seo`); live data whatever the address asks. */
const SEO_ROOT = '/seo';
/**
 * The routes that act for one shopper (`src/app/shopper`; storefront §9): the only ones that read
 * or set a cookie. A preview uses the live store's: its token stays in their query, for links.
 */
const SHOPPER_ROOT = '/shopper';
const SHOPPER_PATHS: ReadonlySet<string> = new Set([
  VISIT_PATH,
  CONSENT_PATH,
  PURCHASE_PATH,
  ...Object.values(CART_PATHS),
  ...Object.values(SHOPPER_FORM_PATHS),
  STORE_PASSWORD_FORM.action,
]);
/**
 * The first-party pages of a shopper, with every address under them (storefront §10): the
 * checkout, an order by its token, and the account. A preview has the live store's.
 */
const CHECKOUT_PATH = '/checkout';
/** An order, and the reviews of what was in it. */
const ORDER_PATH = /^\/orders\/[^/]+(?:\/reviews)?$/;
const ACCOUNT_PATH = '/account';
/** What a marketing email's reader is sent, by the token of its link (MKT-003). */
const PREFERENCES_PATH = /^\/email-preferences\/[^/]+$/;
/** Puts a checkout that was left back into the browser, by the cart and its token (CHK-010). */
const RESTORE_PATH = /^\/cart\/restore\/[^/]+\/[^/]+$/;
/** The route of the theme's 404 template, under a store's live tree, followed by the path. */
const MISSING_ROUTE = '/missing';

/** The runtime's own endpoints on a store's host (`src/app/live/[store]/…/route.ts`). */
const RUNTIME_ENDPOINTS: ReadonlySet<string> = new Set([
  '/search/suggest',
  '/web-vitals',
  PIXELS_PATH,
]);

/** A feed of the store's products, for the channel that asks for it (MKT-002). */
const FEED_PATH = /^\/feeds\/(google|meta)\.xml$/;

function livePage(storeRoot: string, pathname: string): LivePage {
  if (RUNTIME_ENDPOINTS.has(pathname)) return { kind: 'served' };
  const missing = `${storeRoot}${MISSING_ROUTE}${pathname}`;
  const segments = pathSegments(pathname);
  const match = segments === null ? null : matchRoute(segments);
  if (match === null || match.kind === 'not-found') return { kind: 'missing', rewrite: missing };
  return match.resource === null
    ? { kind: 'served' }
    : { kind: 'resource', resource: match.resource, missing };
}

/** The route of `robots.txt`, a sitemap or a blog's feed at `pathname`, under the store's segment; else `null`. */
function crawlerRoute(pathname: string): string | null {
  if (pathname === '/robots.txt') return '/robots';
  if (pathname === '/sitemap.xml') return '/sitemap';
  const blog = feedAt(pathname);
  if (blog !== null) return `/feed/${encodeURIComponent(blog)}`;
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
 * Where a visitor is led who may not see the page, or needs not be asked (TEN-007); `null` for
 * everybody else. Without the password a store shows the page that asks for it, `robots.txt`, which
 * then turns crawlers away, and an order or a customer's preferences to whoever holds the unguessable
 * address. A preview is
 * let through: the API checks its token, and only drafts and the cart's endpoints read it.
 */
function doorOf(
  store: StoreProfile,
  { pathname, searchParams, opens }: RequestAddress,
): string | null {
  const isPreview = (searchParams.get(PREVIEW_PARAMETER) ?? '') !== '';
  const accessKey = store.accessKey ?? null;
  if (accessKey === null || opens(accessKey)) {
    // The page asks for nothing: the store is open to this visitor.
    return pathname === STORE_PASSWORD_FORM.page && !isPreview ? '/' : null;
  }
  const isFree =
    pathname === STORE_PASSWORD_FORM.page ||
    pathname === STORE_PASSWORD_FORM.action ||
    pathname === '/robots.txt' ||
    ORDER_PATH.test(pathname) ||
    PREFERENCES_PATH.test(pathname) ||
    (isPreview && !isFirstPartyPage(pathname));
  return isFree ? null : STORE_PASSWORD_FORM.page;
}

/** Whether the path is of the checkout or an account, which a preview shows as the live store's. */
function isFirstPartyPage(pathname: string): boolean {
  return [CHECKOUT_PATH, ACCOUNT_PATH].some(
    (root) => pathname === root || pathname.startsWith(`${root}/`),
  );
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

  const door = doorOf(store, address);
  if (door !== null) return { kind: 'door', location: door };
  // What a visitor sees with the password must not be kept for one without it.
  const shared = (cacheClass: PageCacheClass): PageCacheClass =>
    store.isPasswordProtected === true ? 'private' : cacheClass;

  const storeSegment = encodeURIComponent(store.id);
  const crawler = crawlerRoute(pathname);
  if (crawler !== null) {
    return {
      kind: 'live',
      rewrite: `${SEO_ROOT}/${storeSegment}${crawler}`,
      cacheClass: shared('public'),
      page: { kind: 'served' },
    };
  }

  const feed = FEED_PATH.exec(pathname)?.[1];
  if (feed !== undefined) {
    return {
      kind: 'live',
      rewrite: `${SHOPPER_ROOT}/${storeSegment}/feeds/${feed}`,
      // It leads to a file for a few minutes only.
      cacheClass: 'private',
      page: { kind: 'served' },
    };
  }

  if (SHOPPER_PATHS.has(pathname)) {
    return {
      kind: 'live',
      rewrite: `${SHOPPER_ROOT}/${storeSegment}${pathname}${queryOf(searchParams)}`,
      cacheClass: 'private',
      page: { kind: 'served' },
    };
  }

  const isUnder = (root: string) => pathname === root || pathname.startsWith(`${root}/`);
  if (
    isUnder(CHECKOUT_PATH) ||
    ORDER_PATH.test(pathname) ||
    PREFERENCES_PATH.test(pathname) ||
    RESTORE_PATH.test(pathname) ||
    // A store that offers no accounts has nothing there: its 404 page answers.
    (store.customerAccounts && isUnder(ACCOUNT_PATH))
  ) {
    return {
      kind: 'shopper-page',
      rewrite: `${SHOPPER_ROOT}/${storeSegment}${pathname}${queryOf(searchParams)}`,
    };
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
      cacheClass: shared(pageCacheClassOf(pathname, query)),
      page: livePage(`${LIVE_ROOT}/${storeSegment}`, pathname),
    };
  }
  return {
    kind: 'draft',
    rewrite: `${DRAFT_ROOT}/${storeSegment}/${encodeURIComponent(token)}${rest}`,
  };
}

/** Where the playground's sample cart is answered (`src/app/playground/cart`). */
export const PLAYGROUND_CART_ROUTE = '/playground/cart';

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

/** The demos of themes (`src/app/demo`, P5.8.4), in every environment. */
const DEMO_ROOT = '/demo';

/** Whether a request is for a theme's demo, or for the sample cart its pages ask for. */
export function isDemoRequest(
  hostname: string | null,
  pathname: string,
  { storesDomain }: { readonly storesDomain: string },
): boolean {
  return (
    hostname === storesDomain &&
    (pathname.startsWith(`${DEMO_ROOT}/`) || pathname === CART_PATHS.read)
  );
}
