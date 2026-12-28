// What the API tells browsers, and what it requires of them (security §6.2 and §6.3): security
// headers on every response; the admin's origin as the only one allowed to call the Auth, Admin
// and System APIs across origins, with credentials, and the platform console's as the only one for
// the Platform API; and, against request forgery, an allowed
// `Origin` plus a custom header on every change to the Auth and Admin APIs. The Storefront API is
// for the sites of headless storefronts, which nobody can list here: pages of any origin may call
// it, without credentials, and the publishable key's own list of origins decides (API design §8).
import {
  type ApiSurface,
  CACHE_TAGS_HEADER,
  ETAG_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IF_MATCH_HEADER,
  IF_NONE_MATCH_HEADER,
  isForgeryProtected,
  PREVIEW_TOKEN_HEADER,
  PUBLISHABLE_KEY_HEADER,
  RATE_LIMIT_HEADERS,
  REQUEST_FORGERY_HEADER,
  type RouteContract,
  storeScopeOf,
  surfaceOfPath,
} from '@sb/contracts';
import { appError } from '@sb/core';

import { bearerTokenOf } from '../tenant/api-clients.ts';
import { AppErrorException } from './problem-filter.ts';

/**
 * Sent with every response. The API answers JSON that no page should frame, run or embed, hence
 * the closed content-security policy; HSTS is ignored by browsers over plain HTTP, so local
 * development is unaffected.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy':
    'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), ' +
    'microphone=(), payment=(), usb=(), interest-cohort=()',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
});

/** The reference UI is a page with scripts and styles: it keeps every header but the policy. */
export const PAGE_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.entries(SECURITY_HEADERS).filter(([name]) => name !== 'content-security-policy'),
  ),
);

/** Headers the admin may send across origins, besides the CORS-safelisted ones. */
const ALLOWED_REQUEST_HEADERS = [
  'content-type',
  REQUEST_FORGERY_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  'traceparent',
  'tracestate',
].join(', ');

/** Response headers the admin may read across origins. */
const EXPOSED_HEADERS = [
  'x-request-id',
  ETAG_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  RATE_LIMIT_HEADERS.limit,
  RATE_LIMIT_HEADERS.remaining,
  RATE_LIMIT_HEADERS.reset,
  RATE_LIMIT_HEADERS.retryAfter,
  'deprecation',
  'sunset',
].join(', ');

/** Preflight results are cached this long by browsers (Chromium caps it at two hours). */
const PREFLIGHT_MAX_AGE_SECONDS = 600;

export interface CrossOriginPolicy {
  /** The origins that may call with credentials: the admin's. */
  readonly allowedOrigins: ReadonlySet<string>;
  /** Those that may call the Platform API: the console's, which may call nothing else. */
  readonly consoleOrigins: ReadonlySet<string>;
}

/** The policy of an admin at `ADMIN_URL` and a platform console, if there is one, at `CONSOLE_URL`. */
export function crossOriginPolicy(adminUrl: string, consoleUrl?: string): CrossOriginPolicy {
  return {
    allowedOrigins: new Set([new URL(adminUrl).origin]),
    consoleOrigins: new Set(consoleUrl === undefined ? [] : [new URL(consoleUrl).origin]),
  };
}

/** Neither app may act in the other's name: a flaw in the admin opens nothing of the console. */
const originsFor = (policy: CrossOriginPolicy, surface: ApiSurface): ReadonlySet<string> =>
  surface === 'platform' ? policy.consoleOrigins : policy.allowedOrigins;

/** What pages of any origin may send to the Storefront API. */
const STOREFRONT_REQUEST_HEADERS = [
  'content-type',
  PUBLISHABLE_KEY_HEADER,
  PREVIEW_TOKEN_HEADER,
  IF_NONE_MATCH_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  'traceparent',
  'tracestate',
].join(', ');

/** The store, and so the response, depends on the credential and the key's allowed origins. */
const STOREFRONT_VARY = ['Origin', 'Authorization', PUBLISHABLE_KEY_HEADER, PREVIEW_TOKEN_HEADER]
  .join(', ')
  .toLowerCase();

/**
 * The CORS headers of an actual request: an allowed origin may read the response, with
 * credentials; any other gets nothing, which the browser enforces. Responses vary by origin. Those
 * of the Storefront API are readable from everywhere, and never with credentials.
 */
export function corsHeaders(
  policy: CrossOriginPolicy,
  origin: string | undefined,
  route: RouteContract | undefined,
): Record<string, string> {
  if (route?.surface === 'storefront') {
    return {
      vary: STOREFRONT_VARY,
      'access-control-allow-origin': '*',
      'access-control-expose-headers': `${EXPOSED_HEADERS}, ${CACHE_TAGS_HEADER}`,
    };
  }
  if (origin === undefined || !originsFor(policy, route?.surface ?? 'system').has(origin)) {
    return { vary: 'Origin' };
  }
  return {
    vary: 'Origin',
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-expose-headers': EXPOSED_HEADERS,
  };
}

/** The answer to a preflight (`OPTIONS` with `Access-Control-Request-Method`). */
export function preflightHeaders(
  policy: CrossOriginPolicy,
  origin: string | undefined,
  path: string,
): Record<string, string> {
  const surface = surfaceOfPath(path);
  if (surface === 'storefront') {
    return {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
      'access-control-allow-headers': STOREFRONT_REQUEST_HEADERS,
      'access-control-max-age': String(PREFLIGHT_MAX_AGE_SECONDS),
    };
  }
  if (origin === undefined || !originsFor(policy, surface).has(origin)) return { vary: 'Origin' };
  return {
    vary: 'Origin',
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
    'access-control-allow-headers': ALLOWED_REQUEST_HEADERS,
    'access-control-max-age': String(PREFLIGHT_MAX_AGE_SECONDS),
  };
}

const FORGERY_REFUSED = appError(
  'forbidden',
  'This request must come from the platform’s own app: its origin or its X-Requested-With header is missing.',
);

/**
 * Refuses a change to the Auth, Admin or Platform API that a page of another site could have made (security
 * §6.3): it must carry an allowed `Origin`, and the custom header, which a browser sends across
 * sites only after a successful preflight. Every browser sends `Origin` with such requests. A
 * request to a store's route with an API token is exempt: `StoreAccess` looks at the token alone,
 * never at a cookie beside it, and no page can add the header to another site's request.
 *
 * @throws {AppErrorException} `forbidden`.
 */
export function checkRequestForgery(
  policy: CrossOriginPolicy,
  route: RouteContract,
  headers: Readonly<Record<string, string | string[] | undefined>>,
): void {
  if (!isForgeryProtected(route)) return;
  const { authorization } = headers;
  if (
    storeScopeOf(route) === 'store-path' &&
    typeof authorization === 'string' &&
    bearerTokenOf(authorization) !== null
  ) {
    return;
  }
  const origin = headers.origin;
  const custom = headers[REQUEST_FORGERY_HEADER];
  if (
    typeof origin !== 'string' ||
    !originsFor(policy, route.surface).has(origin) ||
    typeof custom !== 'string' ||
    custom.trim() === ''
  ) {
    throw new AppErrorException(FORGERY_REFUSED);
  }
}
