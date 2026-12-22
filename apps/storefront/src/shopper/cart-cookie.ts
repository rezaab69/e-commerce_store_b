// The cookie that remembers a shopper's cart on the store's own host (storefront §9; commerce flows
// §3; P4.2.4): the cart's id and the token that proves it. Scripts cannot read it, and only the
// host that set it receives it. Over HTTPS it has the `__Host-` prefix, so that another store on a
// sibling host cannot plant a cart here.
import { CART_TOKEN_PATTERN, CartId } from '@sb/contracts';

export interface CartCredential {
  readonly cartId: string;
  readonly token: string;
}

function cartCookieName(secure: boolean): string {
  return secure ? '__Host-sb_cart' : 'sb_cart';
}

/** The cart a request's `Cookie` header names; `null` without one, or with one that is not ours. */
export function cartOfCookies(header: string | null, secure: boolean): CartCredential | null {
  const prefix = `${cartCookieName(secure)}=`;
  const pair = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (pair === undefined) return null;
  const [id, token, ...rest] = pair.slice(prefix.length).split('.');
  const cartId = CartId.safeParse(id);
  if (!cartId.success || token === undefined || rest.length > 0) return null;
  return CART_TOKEN_PATTERN.test(token) ? { cartId: cartId.data, token } : null;
}

const attributesOf = (secure: boolean) =>
  `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

/** Keeps the cart until it expires. */
export function cartCookie(
  { cartId, token }: CartCredential,
  { expiresAt, now, secure }: { expiresAt: Date; now: Date; secure: boolean },
): string {
  const seconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1_000));
  return `${cartCookieName(secure)}=${cartId}.${token}; Max-Age=${String(seconds)}; ${attributesOf(secure)}`;
}

/** Forgets the cart. */
export function clearedCartCookie(secure: boolean): string {
  return `${cartCookieName(secure)}=; Max-Age=0; ${attributesOf(secure)}`;
}
