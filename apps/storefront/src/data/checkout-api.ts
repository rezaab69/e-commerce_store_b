// The storefront server's client of the Storefront API's checkout and order routes (API design
// §10.3; P4-WP7), with the cart's own, whose contact and addresses the checkout fills. As
// `cart-api.ts`, signed for the store, proving the cart by its token, and without any cache.
import { type ApiClient, createApiClient } from '@sb/api-client';
import {
  CART_ROUTES,
  CART_SHIPPING_ROUTES,
  CART_TOKEN_HEADER,
  CHECKOUT_ROUTES,
  SHOPPER_IP_HEADER,
  STOREFRONT_ORDER_ROUTES,
} from '@sb/contracts';
import { SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';

import type { CartApiOptions } from './cart-api.ts';

const ROUTES = [
  ...CART_ROUTES,
  ...CART_SHIPPING_ROUTES,
  ...CHECKOUT_ROUTES,
  ...STOREFRONT_ORDER_ROUTES,
] as const;

export type CheckoutApi = ApiClient<typeof ROUTES>;

/** How long a shopper waits, at most: the API itself waits up to twice 10 s for a provider. */
const TIMEOUT_MS = 30_000;

export function createCheckoutApi({
  baseUrl,
  keys,
  storeId,
  cartToken,
  shopperIp,
  clock,
  fetch: fetchImpl = globalThis.fetch,
}: CartApiOptions): CheckoutApi {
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
  return createApiClient(ROUTES, { baseUrl, fetch: signedFetch });
}
