// The storefront server's client of the Storefront API's form routes (API design §10.3; P5-WP6):
// signed with a service token of the store, naming the shopper's address for the API's limits.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { STOREFRONT_FORM_ROUTES } from '@sb/contracts';

import { type SignedApi, signedFetch } from './signed-fetch.ts';

export function createFormsApi(options: SignedApi): ApiClient<typeof STOREFRONT_FORM_ROUTES> {
  return createApiClient(STOREFRONT_FORM_ROUTES, {
    baseUrl: options.baseUrl,
    fetch: signedFetch(options),
  });
}
