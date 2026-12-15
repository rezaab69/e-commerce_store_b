// The `storefront` client over the Storefront API (storefront §3.2, §7): what a loader's calls ask
// the API for. The caller makes the typed API client, with the address, the credential and the
// caching of its requests, and wraps the result in `tagStorefrontClient`.
import { type ApiClient, ApiError } from '@sb/api-client';
import type { STOREFRONT_ROUTES } from '@sb/contracts';

import type { Reference, StorefrontClient } from '../data/client.ts';
import type { Shown } from '../data/types.ts';

export type StorefrontApi = ApiClient<typeof STOREFRONT_ROUTES>;

/**
 * Gives an answer the types themes know. Nothing changes at run time: the API client checked the
 * answer against its contract, and the API sanitizes descriptions when they are written.
 */
function shown<T>(answer: T): Shown<T> {
  return answer as Shown<T>;
}

/** `null` where the API finds nothing, as for a product that is not on sale. */
async function orNull<T>(answer: Promise<T>): Promise<Shown<T> | null> {
  try {
    return shown(await answer);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** The route's parameter: the API takes an identifier where it takes a handle. */
function keyOf(reference: Reference): string {
  return 'id' in reference ? reference.id : reference.handle;
}

/** Every call rejects with the API client's `ApiError` when the API cannot answer it. */
export function createStorefrontClient(api: StorefrontApi): StorefrontClient {
  return Object.freeze({
    products: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontProduct({ params: { productHandle: keyOf(reference) } })),
      list: async (ids: readonly string[]) =>
        ids.length === 0
          ? []
          : shown((await api.listStorefrontProducts({ query: { ids: ids.join(',') } })).data),
      recommendations: async (productId: string, options = {}) => {
        const answer = await orNull(
          api.listStorefrontRecommendations({
            params: { productHandle: productId },
            query: options,
          }),
        );
        return answer?.data ?? [];
      },
    }),
    collections: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontCollection({ params: { collectionHandle: keyOf(reference) } })),
      list: async (ids: readonly string[]) =>
        ids.length === 0
          ? []
          : shown((await api.listStorefrontCollections({ query: { ids: ids.join(',') } })).data),
      all: async (options = {}) =>
        shown((await api.listStorefrontCollections({ query: options })).data),
      products: async (collectionId: string, options = {}) => {
        const answer = await orNull(
          api.listStorefrontCollectionProducts({
            params: { collectionHandle: collectionId },
            query: options,
          }),
        );
        return answer?.data ?? [];
      },
    }),
    menus: Object.freeze({
      get: (reference: Reference) =>
        orNull(api.getStorefrontMenu({ params: { menuHandle: keyOf(reference) } })),
    }),
    // The Storefront API has no pages yet (P5): a section that asks for one renders its empty
    // state, as it does for one that was deleted.
    pages: Object.freeze({ get: () => Promise.resolve(null) }),
  });
}
