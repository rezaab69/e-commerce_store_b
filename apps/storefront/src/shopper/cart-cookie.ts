// The cookie that remembers a shopper's cart on the store's own host (storefront §9; commerce flows
// §3; P4.2.4): the cart's id and the token that proves it.
import { CART_TOKEN_PATTERN, CartId } from '@sb/contracts';

import { clearedCookie, cookieValue, setCookie } from './cookies.ts';

export interface CartCredential {
  readonly cartId: string;
  readonly token: string;
}

const cartCookieOf = (secure: boolean) => ({ name: 'sb_cart', secure });

/** The cart a request's `Cookie` header names; `null` without one, or with one that is not ours. */
export function cartOfCookies(header: string | null, secure: boolean): CartCredential | null {
  const [id, token, ...rest] = (cookieValue(header, cartCookieOf(secure)) ?? '').split('.');
  const cartId = CartId.safeParse(id);
  if (!cartId.success || token === undefined || rest.length > 0) return null;
  return CART_TOKEN_PATTERN.test(token) ? { cartId: cartId.data, token } : null;
}

/** Keeps the cart until it expires. */
export function cartCookie(
  { cartId, token }: CartCredential,
  { expiresAt, now, secure }: { expiresAt: Date; now: Date; secure: boolean },
): string {
  return setCookie(cartCookieOf(secure), `${cartId}.${token}`, { expiresAt, now });
}

/** Forgets the cart. */
export function clearedCartCookie(secure: boolean): string {
  return clearedCookie(cartCookieOf(secure));
}
