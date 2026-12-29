// The data of a store for the preview, from its Storefront API.
import { createApiClient } from '@sb/api-client';
import { PUBLISHABLE_KEY_HEADER, THEME_DATA_ROUTES } from '@sb/contracts';
import { isCurrencyCode } from '@sb/core';
import { createStorefrontClient } from '@sb/theme-sdk/runtime';

import type { PreviewSource } from './load.tsx';

/** A store whose data the preview shows. */
export interface StoreAccess {
  /** Where the platform's API is, such as `https://api.example.com`. */
  readonly apiUrl: string;
  readonly publishableKey: string;
}

/** The data of a store, read as any program without a server reads it. */
export async function storeSource({ apiUrl, publishableKey }: StoreAccess): Promise<PreviewSource> {
  const api = createApiClient(THEME_DATA_ROUTES, {
    baseUrl: apiUrl,
    fetch: (input, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set(PUBLISHABLE_KEY_HEADER, publishableKey);
      return fetch(input, { ...init, headers });
    },
  });
  const { currencyCode, customerAccounts, name, policies, timezone } =
    await api.getStorefrontStore();
  if (!isCurrencyCode(currencyCode)) throw new Error(`Unknown currency ${currencyCode}`);
  return {
    storefront: createStorefrontClient(api),
    isSample: false,
    store: { name, customerAccounts, policies },
    currency: currencyCode,
    timeZone: timezone,
  };
}
