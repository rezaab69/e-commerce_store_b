// The storefront server's client of the preference routes behind a marketing email's link (API
// design §10.3; MKT-003), signed with a service token of the store.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { EMAIL_PREFERENCE_ROUTES } from '@sb/contracts';

import { type SignedApi, signedFetch } from './signed-fetch.ts';

export type PreferencesApi = ApiClient<typeof EMAIL_PREFERENCE_ROUTES>;

export function createPreferencesApi(options: SignedApi): PreferencesApi {
  return createApiClient(EMAIL_PREFERENCE_ROUTES, {
    baseUrl: options.baseUrl,
    fetch: signedFetch(options),
  });
}
