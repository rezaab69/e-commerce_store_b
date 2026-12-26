// `fetch` as the storefront server asks the Storefront API for one shopper: signed with a service
// token of the store, naming the shopper's address for the API's limits, kept by no cache.
import { SHOPPER_IP_HEADER } from '@sb/contracts';
import { type KeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import type { Clock } from '@sb/core';

/** How long a shopper waits for the API, at most. */
const TIMEOUT_MS = 10_000;

export interface SignedApi {
  readonly baseUrl: string;
  readonly keys: KeyRing;
  readonly storeId: string;
  /** `null` when no trusted proxy names it. */
  readonly shopperIp: string | null;
  readonly clock: Clock;
}

export function signedFetch({ keys, storeId, shopperIp, clock }: SignedApi): typeof fetch {
  return (input, init = {}) => {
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
}
