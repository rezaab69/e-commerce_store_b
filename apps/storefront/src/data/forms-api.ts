// The storefront server's client of the Storefront API's form routes (API design §10.3; P5-WP6):
// signed with a service token of the store, naming the shopper's address for the API's limits.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { SHOPPER_IP_HEADER, STOREFRONT_FORM_ROUTES } from '@sb/contracts';
import { type KeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import type { Clock } from '@sb/core';

/** How long a shopper waits for the API, at most. */
const TIMEOUT_MS = 10_000;

export function createFormsApi({
  baseUrl,
  keys,
  storeId,
  shopperIp,
  clock,
}: {
  readonly baseUrl: string;
  readonly keys: KeyRing;
  readonly storeId: string;
  /** `null` when no trusted proxy names it. */
  readonly shopperIp: string | null;
  readonly clock: Clock;
}): ApiClient<typeof STOREFRONT_FORM_ROUTES> {
  const signedFetch: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set(
      'authorization',
      `Bearer ${signToken(SERVICE_TOKEN, keys, { storeId }, clock.now())}`,
    );
    if (shopperIp !== null) headers.set(SHOPPER_IP_HEADER, shopperIp);
    return fetch(input, {
      ...init,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  };
  return createApiClient(STOREFRONT_FORM_ROUTES, { baseUrl, fetch: signedFetch });
}
