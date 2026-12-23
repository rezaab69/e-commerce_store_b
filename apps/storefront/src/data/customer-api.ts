// The storefront server's client of the Storefront API's shopper account routes (API design §10.3;
// P4-WP3), and of claiming a cart, which needs a signed-in shopper too. Signed with a service token
// of the store, as `cart-api.ts`, and with no cache, so that no answer about one shopper can ever
// reach another.
import { type ApiClient, createApiClient } from '@sb/api-client';
import {
  claimCart,
  CUSTOMER_TOKEN_HEADER,
  SHOPPER_ACCOUNT_ROUTES,
  SHOPPER_IP_HEADER,
  SHOPPER_ORDER_ROUTES,
} from '@sb/contracts';
import { type KeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import type { Clock } from '@sb/core';

const ROUTES = [...SHOPPER_ACCOUNT_ROUTES, ...SHOPPER_ORDER_ROUTES, claimCart] as const;

export type CustomerApi = ApiClient<typeof ROUTES>;

export interface CustomerApiOptions {
  readonly baseUrl: string;
  readonly keys: KeyRing;
  readonly storeId: string;
  /** Proves the shopper's session; `null` while signing in. */
  readonly customerToken: string | null;
  /** Whom the request is for: their address, when a proxy named it, and their browser. */
  readonly shopper: { readonly ip: string | null; readonly userAgent: string | null };
  readonly clock: Clock;
  readonly fetch?: typeof fetch;
}

/** How long a shopper waits for the API, at most. */
const TIMEOUT_MS = 10_000;

export function createCustomerApi({
  baseUrl,
  keys,
  storeId,
  customerToken,
  shopper,
  clock,
  fetch: fetchImpl = globalThis.fetch,
}: CustomerApiOptions): CustomerApi {
  const signedFetch: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set(
      'authorization',
      `Bearer ${signToken(SERVICE_TOKEN, keys, { storeId }, clock.now())}`,
    );
    if (customerToken !== null) headers.set(CUSTOMER_TOKEN_HEADER, customerToken);
    if (shopper.ip !== null) headers.set(SHOPPER_IP_HEADER, shopper.ip);
    if (shopper.userAgent !== null) headers.set('user-agent', shopper.userAgent);
    return fetchImpl(input, {
      ...init,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  };
  return createApiClient(ROUTES, { baseUrl, fetch: signedFetch });
}
