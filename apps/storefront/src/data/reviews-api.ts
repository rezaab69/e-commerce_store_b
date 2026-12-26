// The storefront server's client of the reviews of an order (API design §10.3; CAT-011), signed with
// a service token of the store.
import { type ApiClient, createApiClient } from '@sb/api-client';
import { listOrderReviews, writeReview } from '@sb/contracts';

import { type SignedApi, signedFetch } from './signed-fetch.ts';

const ROUTES = [listOrderReviews, writeReview] as const;

export type ReviewsApi = ApiClient<typeof ROUTES>;

export function createReviewsApi(options: SignedApi): ReviewsApi {
  return createApiClient(ROUTES, { baseUrl: options.baseUrl, fetch: signedFetch(options) });
}
