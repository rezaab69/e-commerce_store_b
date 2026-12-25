// The storefront server's client of the Storefront API (API design §4, §10.3): the typed client
// over the public contracts, each request signed with a service token that names the shopper's
// host or the store, and a preview token passed on in draft mode. Answers without a preview token
// go through the storefront's cache; drafts never do (storefront §11).
import { type ApiClient, createApiClient } from '@sb/api-client';
import { PREVIEW_TOKEN_HEADER, THEME_DATA_ROUTES } from '@sb/contracts';
import {
  type KeyRing,
  SERVICE_TOKEN,
  type ServiceClaims,
  signToken,
} from '@sb/contracts/signed-token';
import type { Clock } from '@sb/core';

/** The storefront's cache of answers: shared (`shared-cache.ts`) or the instance's own. */
interface AnswerCache {
  get(
    key: string,
    send: (headers: Headers) => Promise<Response>,
    storeId?: string | null,
  ): Promise<Response>;
}

export type StoreApi = ApiClient<typeof THEME_DATA_ROUTES>;

export interface StoreApiOptions {
  readonly baseUrl: string;
  readonly keys: KeyRing;
  /** What the service token asserts: the host a shopper came to, or the store. */
  readonly claims: ServiceClaims;
  /** In draft mode, the editor's preview token. */
  readonly previewToken?: string | null;
  readonly cache?: AnswerCache | null;
  readonly clock: Clock;
  readonly fetch?: typeof fetch;
}

/** The cache key of a request: everything its answer depends on. */
function cacheKeyOf(claims: ServiceClaims, url: string): string {
  return `${'host' in claims ? `host:${claims.host}` : `store:${claims.storeId}`} ${url}`;
}

export function createStoreApi({
  baseUrl,
  keys,
  claims,
  previewToken = null,
  cache = null,
  clock,
  fetch: fetchImpl = globalThis.fetch,
}: StoreApiOptions): StoreApi {
  const signedFetch: typeof fetch = (input, init = {}) => {
    const send = (extra: Headers) => {
      const headers = new Headers(init.headers);
      // A token per request: it lives five minutes, and signing one takes microseconds.
      headers.set('authorization', `Bearer ${signToken(SERVICE_TOKEN, keys, claims, clock.now())}`);
      if (previewToken !== null) headers.set(PREVIEW_TOKEN_HEADER, previewToken);
      extra.forEach((value, name) => {
        headers.set(name, value);
      });
      // Next.js keeps its own data cache out of it: this module decides what is kept.
      return fetchImpl(input, { ...init, headers, cache: 'no-store' });
    };
    const method = (init.method ?? 'GET').toUpperCase();
    if (cache === null || previewToken !== null || method !== 'GET') return send(new Headers());
    const url = input instanceof Request ? input.url : String(input);
    return cache.get(cacheKeyOf(claims, url), send, 'storeId' in claims ? claims.storeId : null);
  };
  return createApiClient(THEME_DATA_ROUTES, { baseUrl, fetch: signedFetch });
}
