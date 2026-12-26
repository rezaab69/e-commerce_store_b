// The storefront server's client of the Storefront API's measuring routes (API design §10.3; P6-WP4,
// P6-WP5): signed with a service token of the store, for the shopper whose address and browser it
// names. The API makes a pseudonym of the two and keeps neither.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { STOREFRONT_EVENT_ROUTES, STOREFRONT_TRACKING_ROUTES } from '@sb/contracts';

import { type SignedApi, signedFetch } from './signed-fetch.ts';

const ROUTES = [...STOREFRONT_EVENT_ROUTES, ...STOREFRONT_TRACKING_ROUTES] as const;

export type EventsApi = ApiClient<typeof ROUTES>;

export function createEventsApi({
  userAgent,
  ...options
}: SignedApi & { readonly userAgent: string | null }): EventsApi {
  const signed = signedFetch(options);
  return createApiClient(ROUTES, {
    baseUrl: options.baseUrl,
    fetch: (input, init = {}) => {
      const headers = new Headers(init.headers);
      if (userAgent !== null) headers.set('user-agent', userAgent);
      return signed(input, { ...init, headers });
    },
  });
}
