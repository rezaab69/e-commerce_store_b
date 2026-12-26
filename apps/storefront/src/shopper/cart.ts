// The cart's endpoints on a store's own host (storefront §9; commerce flows §3; P4.2.4). They read
// the shopper's cookie, call the Storefront API on their behalf, and answer the cart ready to show
// (`cart-text.ts`). Every answer is of one shopper: never cacheable, and changes only from a page
// of the store itself.
import { ApiError } from '@sb/api-client';
import {
  type Cart,
  CART_LINE_QUANTITY_MAX,
  CART_NOTE_MAX_LENGTH,
  CartLineId,
  CartLineInput,
  DISCOUNT_CODE_MAX_LENGTH,
  ProductId,
} from '@sb/contracts';
import type { Clock } from '@sb/core';
import type { StorefrontVariant } from '@sb/theme-sdk';
import { CART_PAGE, type CartAnswer, PREVIEW_PARAMETER } from '@sb/theme-sdk/runtime';
import { z } from 'zod';

import type { CartApi } from '../data/cart-api.ts';
import type { CustomerApi } from '../data/customer-api.ts';
import { bodyOf, parsedJson } from '../render/request-body.ts';
import { previewPath } from '../render/suggest.ts';
import {
  type CartCredential,
  cartCookie,
  cartOfCookies,
  clearedCartCookie,
} from './cart-cookie.ts';
import { type CartText, emptyCart, refusalText, shownCart } from './cart-text.ts';
import { isSameOrigin } from './same-origin.ts';
import { sessionOfCookies } from './session-cookie.ts';

type CartBody = z.output<typeof Cart>;

/** What the browser posts, at most: a line with every property at its longest, in UTF-8. */
const MAX_BODY_BYTES = 64 * 1_024;

/** What finding a variant by its options needs of a product. */
interface SoldProduct {
  readonly handle: string;
  readonly variants: readonly Pick<StorefrontVariant, 'id' | 'options' | 'available'>[];
}

export interface CartRequestScope {
  readonly request: Request;
  /** The API as the holder of a cart's token, or as a shopper without a cart. */
  readonly api: (cartToken: string | null) => CartApi;
  /** A product of the live store; `null` when it is not for sale. */
  readonly product: (id: string) => Promise<SoldProduct | null>;
  /** The API as a signed-in shopper, whose cart follows them from device to device. */
  readonly customer: (customerToken: string) => Pick<CustomerApi, 'claimCart'>;
  readonly currency: string;
  readonly text: CartText;
  readonly clock: Clock;
  /** Whether shoppers reach stores over HTTPS. */
  readonly secure: boolean;
  /** Something was put into a cart (ANL-003). */
  readonly onAdded?: (cartId: string) => void;
  readonly onFailure: (error: unknown) => void;
}

export type CartAction = 'read' | 'add' | 'change' | 'note' | 'discount';

const additionSchema = CartLineInput.pick({ variantId: true, quantity: true, properties: true });
const changeSchema = z.object({
  lineId: CartLineId,
  quantity: z.int().min(0).max(CART_LINE_QUANTITY_MAX),
});
const noteSchema = z.object({ note: z.string().max(CART_NOTE_MAX_LENGTH) });
const discountSchema = z.object({
  code: z.string().trim().min(1).max(DISCOUNT_CODE_MAX_LENGTH),
  applied: z.boolean(),
});

/** What the product form posts without JavaScript (`id`, `quantity`). */
/** What a posted product form asks for, or the page that lets the shopper ask again. */
type FormAddition = { readonly line: unknown } | { readonly page: string };

/**
 * Reads the product form as the browser posts it. `id` names the variant once the page's script
 * runs, or where scripts are off. Until then the form says what the shopper sees: the product, the
 * values picked (`option.0`, `option.1`, …) and, for a page without a picker, the variant `shown`.
 * A combination that does not exist or is sold out leads back to the product, never to a cart in
 * which it is silently missing.
 */
async function additionOfForm(scope: CartRequestScope, body: string): Promise<FormAddition> {
  const form = new URLSearchParams(body);
  const line = (variantId: string | null): FormAddition => ({
    line: { variantId, quantity: Number(form.get('quantity') ?? '1') },
  });
  const named = form.get('id');
  const productId = ProductId.safeParse(form.get('product'));
  if (named !== null || !productId.success) return line(named);
  if (!form.has('option.0')) return line(form.get('shown'));
  const product = await scope.product(productId.data);
  if (product === null) return line(null);
  const variant = product.variants.find(({ options }) =>
    options.every((value, index) => form.get(`option.${String(index)}`) === value),
  );
  if (variant?.available === true) return line(variant.id);
  const page = new URL(`/products/${encodeURIComponent(product.handle)}`, scope.request.url);
  if (variant !== undefined) page.searchParams.set('variant', variant.id);
  const { previewToken } = scope.text;
  if (previewToken !== null) page.searchParams.set(PREVIEW_PARAMETER, previewToken);
  return { page: `${page.pathname}${page.search}` };
}

/** The cart, `null` for none, and the credential to remember it by. */
type Found =
  | { readonly cart: CartBody; readonly credential: CartCredential }
  | { readonly cart: null; readonly credential: null };

const NONE: Found = { cart: null, credential: null };

/** Who asks: the cart and the session their cookies name. */
interface Shopper {
  readonly credential: CartCredential | null;
  readonly session: string | null;
}

const hasStatus = (error: unknown, ...statuses: number[]): boolean =>
  error instanceof ApiError && error.status !== null && statuses.includes(error.status);

/** Refused for a reason the shopper is told; anything else is a fault. */
export const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && hasStatus(error, 400, 404, 409, 422, 429);

/** Whether the cart was bought: the shopper starts another. */
const isCompleted = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.problem?.code === 'conflict';

/** Whether the cart the cookie names can no longer be used: another takes its place. */
export const isGone = (error: unknown): boolean => hasStatus(error, 404) || isCompleted(error);

/**
 * The cart of a signed-in shopper, whatever device it was filled on, merged with `held` when this
 * device has one (P4.3.5). The API answers it with a new token, and the older one stops working:
 * that is why a cookie's cart can be gone while the shopper still has one. None for a shopper who
 * is not signed in or has no cart.
 */
async function claim(
  scope: CartRequestScope,
  { session }: Shopper,
  held: CartCredential | null,
): Promise<Found> {
  if (session === null) return NONE;
  try {
    const { token, ...cart } = await scope.customer(session).claimCart({
      body: { cart: held === null ? null : { id: held.cartId, token: held.token } },
    });
    return { cart, credential: { cartId: cart.id, token } };
  } catch (error) {
    // No cart, a session that has ended, or a store that turned accounts off.
    if (hasStatus(error, 401, 403, 404)) return NONE;
    throw error;
  }
}

/** The shopper's cart as it is now; none once it expired, was deleted or was bought. */
async function read(scope: CartRequestScope, shopper: Shopper): Promise<Found> {
  const { credential } = shopper;
  if (credential === null) return claim(scope, shopper, null);
  try {
    const cart = await scope
      .api(credential.token)
      .getCart({ params: { cartId: credential.cartId } });
    if (cart.status !== 'completed') return { cart, credential };
  } catch (error) {
    if (!hasStatus(error, 404)) throw error;
  }
  return claim(scope, shopper, null);
}

/** Makes `change` to the cart the cookie names, or once that is gone, to the shopper's own. */
async function changed(
  scope: CartRequestScope,
  shopper: Shopper,
  change: (credential: CartCredential) => Promise<CartBody>,
): Promise<Found> {
  const { credential } = shopper;
  if (credential !== null) {
    try {
      return { cart: await change(credential), credential };
    } catch (error) {
      if (!isGone(error) || shopper.session === null) throw error;
    }
  }
  const { credential: own } = await claim(scope, shopper, null);
  return own === null ? NONE : { cart: await change(own), credential: own };
}

async function add(
  scope: CartRequestScope,
  shopper: Shopper,
  line: z.output<typeof additionSchema>,
): Promise<Found> {
  try {
    const found = await changed(scope, shopper, ({ cartId, token }) =>
      scope.api(token).addCartLine({ params: { cartId }, body: line }),
    );
    if (found.cart !== null) return found;
  } catch (error) {
    if (!isGone(error)) throw error;
  }
  const { token, ...cart } = await scope.api(null).createCart({ body: { lines: [line] } });
  const created = { cart, credential: { cartId: cart.id, token } };
  try {
    const own = await claim(scope, shopper, created.credential);
    return own.cart === null ? created : own;
  } catch (error) {
    // The line is in the cart: that it is not the account's yet is no reason to say otherwise.
    scope.onFailure(error);
    return created;
  }
}

/** Makes the change `body` asks for; `null` when it asks for nothing this action does. */
function changeOf(
  scope: CartRequestScope,
  action: Exclude<CartAction, 'read'>,
  body: unknown,
): ((shopper: Shopper) => Promise<Found>) | null {
  if (action === 'add') {
    const line = additionSchema.safeParse(body);
    return line.success ? (shopper) => add(scope, shopper, line.data) : null;
  }
  if (action === 'note') {
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) return null;
    const note = parsed.data.note.trim() === '' ? null : parsed.data.note;
    return (shopper) =>
      changed(scope, shopper, ({ cartId, token }) =>
        scope.api(token).updateCart({ params: { cartId }, body: { note } }),
      );
  }
  if (action === 'discount') {
    const parsed = discountSchema.safeParse(body);
    if (!parsed.success) return null;
    const { code, applied } = parsed.data;
    return (shopper) =>
      changed(scope, shopper, ({ cartId, token }) => {
        const api = scope.api(token);
        return applied
          ? api.applyCartDiscountCode({ params: { cartId }, body: { code } })
          : api.removeCartDiscountCode({ params: { cartId, code } });
      });
  }
  const parsed = changeSchema.safeParse(body);
  if (!parsed.success) return null;
  const { lineId, quantity } = parsed.data;
  return (shopper) =>
    changed(scope, shopper, ({ cartId, token }) => {
      const api = scope.api(token);
      const params = { cartId, lineId };
      return quantity === 0
        ? api.removeCartLine({ params })
        : api.updateCartLine({ params, body: { quantity } });
    });
}

function answered(scope: CartRequestScope, found: Found, message: string | null): Response {
  const { secure, clock, currency, text } = scope;
  const { cart, credential } = found;
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  if (cart !== null) {
    const expiresAt = new Date(cart.expiresAt);
    headers.append('set-cookie', cartCookie(credential, { expiresAt, now: clock.now(), secure }));
  } else if (cartOfCookies(scope.request.headers.get('cookie'), secure) !== null) {
    headers.append('set-cookie', clearedCartCookie(secure));
  }
  const body: CartAnswer = {
    cart: cart === null ? emptyCart(currency, text) : shownCart(cart, text),
    message,
  };
  return Response.json(body, { status: message === null ? 200 : 409, headers });
}

function plain(status: number, message: string | null = null): Response {
  const body: CartAnswer = { cart: null, message };
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
}

/**
 * The answer to an endpoint of the cart: 200 with the cart; 409 with the cart and why the change
 * was refused; 400 and 403 for a request no page of the store makes; 503 while the API is away.
 */
async function respond(scope: CartRequestScope, action: CartAction, body: unknown) {
  const { request, secure, text } = scope;
  const cookies = request.headers.get('cookie');
  const shopper: Shopper = {
    credential: cartOfCookies(cookies, secure),
    session: sessionOfCookies(cookies, secure),
  };
  try {
    if (action === 'read') return answered(scope, await read(scope, shopper), null);
    const change = changeOf(scope, action, body);
    if (change === null) return plain(400);
    try {
      const found = await change(shopper);
      if (action === 'add' && found.cart !== null) scope.onAdded?.(found.cart.id);
      return answered(scope, found, null);
    } catch (error) {
      if (!isRefusal(error)) throw error;
      const now = await read(scope, shopper);
      // The line was removed elsewhere, or the cart is gone: what was asked for is moot.
      const moot = isGone(error);
      return answered(
        scope,
        now,
        moot ? null : refusalText(error.problem, now.cart?.currency ?? scope.currency, text),
      );
    }
  } catch (error) {
    scope.onFailure(error);
    return plain(503, text.t('storefront.cart.failed'));
  }
}

export async function cartResponse(scope: CartRequestScope, action: CartAction): Promise<Response> {
  const { request, text } = scope;
  if (action === 'read') return respond(scope, action, undefined);
  if (!isSameOrigin(request.headers)) return plain(403);
  const sent = await bodyOf(request, MAX_BODY_BYTES);
  if (sent === null) return plain(413);
  const type = request.headers.get('content-type') ?? '';
  if (type.startsWith('application/json')) return respond(scope, action, parsedJson(sent));
  if (action !== 'add' || !type.startsWith('application/x-www-form-urlencoded')) return plain(415);
  // The product form without JavaScript, or before it ran: the browser goes on to the cart's page.
  const headers = new Headers({
    'cache-control': 'private, no-store',
    location: previewPath(CART_PAGE, text.previewToken),
  });
  let addition: FormAddition;
  try {
    addition = await additionOfForm(scope, sent);
  } catch (error) {
    scope.onFailure(error);
    return new Response(null, { status: 303, headers });
  }
  if ('page' in addition) {
    headers.set('location', addition.page);
    return new Response(null, { status: 303, headers });
  }
  const answer = await respond(scope, action, addition.line);
  for (const cookie of answer.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}
