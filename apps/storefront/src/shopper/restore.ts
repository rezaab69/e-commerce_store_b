// The link of the email about a checkout that was left (CHK-010; P6.3.2), on the store's own host: it
// puts the cart back into this browser, whatever device it was filled on, enters the discount code
// the email offered, and leads on to the checkout. Mail scanners open links too. Nothing of what
// happens here tells that the shopper is back: that is the checkout's page, once it reads the cart.
import { CART_TOKEN_PATTERN, CartId, DISCOUNT_CODE_MAX_LENGTH } from '@sb/contracts';
import { ApiError } from '@sb/api-client';
import type { Clock } from '@sb/core';
import { CART_PAGE } from '@sb/theme-sdk/runtime';

import type { CartApi } from '../data/cart-api.ts';
import { isGone, isRefusal } from './cart.ts';
import { cartCookie } from './cart-cookie.ts';

const CHECKOUT_PAGE = '/checkout';
const CART_LOCKED = 'cart_locked';

export interface RestoreScope {
  readonly request: Request;
  readonly cart: string;
  readonly token: string;
  readonly api: (cartToken: string) => Pick<CartApi, 'updateCart' | 'applyCartDiscountCode'>;
  readonly clock: Clock;
  readonly secure: boolean;
  /** How long the browser keeps the cart when the API does not say. */
  readonly keepMs: number;
  readonly onFailure: (error: unknown) => void;
}

function leadTo(location: string, cookie: string | null = null): Response {
  const headers = new Headers({
    'cache-control': 'private, no-store',
    // The address opens the cart.
    'referrer-policy': 'no-referrer',
    location,
  });
  if (cookie !== null) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

const isBeingPaid = (error: unknown): boolean =>
  error instanceof ApiError && error.problem?.code === CART_LOCKED;

export async function restoreResponse(scope: RestoreScope): Promise<Response> {
  const { request, token, clock, secure, keepMs, onFailure } = scope;
  const parsed = CartId.safeParse(scope.cart);
  if (!parsed.success || !CART_TOKEN_PATTERN.test(token)) return leadTo(CART_PAGE);
  const cartId = parsed.data;
  const api = scope.api(token);
  const now = clock.now();
  const remembered = (expiresAt: Date) => cartCookie({ cartId, token }, { expiresAt, now, secure });
  let expiresAt: Date;
  try {
    // Changes nothing, but answers only for a cart that can still be bought.
    const cart = await api.updateCart({ params: { cartId }, body: {} });
    expiresAt = new Date(cart.expiresAt);
  } catch (error) {
    if (isBeingPaid(error)) {
      return leadTo(CHECKOUT_PAGE, remembered(new Date(now.getTime() + keepMs)));
    }
    // Bought or deleted: the cart this browser has now, if any, stays.
    if (!isGone(error)) onFailure(error);
    return leadTo(CART_PAGE);
  }
  const code = new URL(request.url).searchParams.get('code')?.trim() ?? '';
  if (code !== '' && code.length <= DISCOUNT_CODE_MAX_LENGTH) {
    try {
      await api.applyCartDiscountCode({ params: { cartId }, body: { code } });
    } catch (error) {
      // One that no longer applies is no reason to keep the shopper from their cart.
      if (!isRefusal(error)) onFailure(error);
    }
  }
  return leadTo(CHECKOUT_PAGE, remembered(expiresAt));
}
