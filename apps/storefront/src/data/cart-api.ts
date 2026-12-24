// The storefront server's client of the Storefront API's cart routes (API design §10.3; P4.2.4):
// signed with a service token of the store, as `store-api.ts`, and proving a cart with its token.
// It has no cache at all, so that no answer about one shopper's cart can ever reach another.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { CART_ROUTES, CART_TOKEN_HEADER, SHOPPER_IP_HEADER } from '@sb/contracts';
import { type KeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import type { Clock } from '@sb/core';

export type CartApi = ApiClient<typeof CART_ROUTES>;

export interface CartApiOptions {
  readonly baseUrl: string;
  readonly keys: KeyRing;
  readonly storeId: string;
  /** Proves the shopper's cart; `null` to create one. */
  readonly cartToken: string | null;
  /** The shopper's own address, for the API's limits; `null` when no trusted proxy names it. */
  readonly shopperIp: string | null;
  readonly clock: Clock;
  readonly fetch?: typeof fetch;
}

/** How long a shopper waits for the API, at most. */
const TIMEOUT_MS = 10_000;

export function createCartApi({
  baseUrl,
  keys,
  storeId,
  cartToken,
  shopperIp,
  clock,
  fetch: fetchImpl = globalThis.fetch,
}: CartApiOptions): CartApi {
  const signedFetch: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set(
      'authorization',
      `Bearer ${signToken(SERVICE_TOKEN, keys, { storeId }, clock.now())}`,
    );
    if (cartToken !== null) headers.set(CART_TOKEN_HEADER, cartToken);
    if (shopperIp !== null) headers.set(SHOPPER_IP_HEADER, shopperIp);
    return fetchImpl(input, {
      ...init,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  };
  return createApiClient(CART_ROUTES, { baseUrl, fetch: signedFetch });
}
