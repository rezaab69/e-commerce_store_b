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
} from '@sb/contracts';
import type { Clock } from '@sb/core';
import { CART_PAGE, type CartAnswer } from '@sb/theme-sdk/runtime';
import { z } from 'zod';

import type { CartApi } from '../data/cart-api.ts';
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

type CartBody = z.output<typeof Cart>;

/** What the browser posts, at most: a line with every property at its longest, in UTF-8. */
const MAX_BODY_BYTES = 64 * 1_024;

export interface CartRequestScope {
  readonly request: Request;
  /** The API as the holder of a cart's token, or as a shopper without a cart. */
  readonly api: (cartToken: string | null) => CartApi;
  readonly currency: string;
  readonly text: CartText;
  readonly clock: Clock;
  /** Whether shoppers reach stores over HTTPS. */
  readonly secure: boolean;
  readonly onFailure: (error: unknown) => void;
}

export type CartAction = 'read' | 'add' | 'change' | 'note';

const additionSchema = CartLineInput.pick({ variantId: true, quantity: true, properties: true });
const changeSchema = z.object({
  lineId: CartLineId,
  quantity: z.int().min(0).max(CART_LINE_QUANTITY_MAX),
});
const noteSchema = z.object({ note: z.string().max(CART_NOTE_MAX_LENGTH) });

/** What the product form posts without JavaScript (`id`, `quantity`). */
function additionOfForm(body: string): unknown {
  const form = new URLSearchParams(body);
  return { variantId: form.get('id'), quantity: Number(form.get('quantity') ?? '1') };
}

/** The cart, `null` for none, and the credential to remember it by. */
interface Found {
  readonly cart: CartBody | null;
  readonly credential: CartCredential | null;
}

const NONE: Found = { cart: null, credential: null };

const hasStatus = (error: unknown, ...statuses: number[]): boolean =>
  error instanceof ApiError && error.status !== null && statuses.includes(error.status);

/** Refused for a reason the shopper is told; anything else is a fault. */
const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && hasStatus(error, 400, 404, 409, 422, 429);

/** Whether the cart was bought: the shopper starts another. */
const isCompleted = (error: unknown) =>
  error instanceof ApiError && error.status === 409 && error.problem?.code === 'conflict';

/** The shopper's cart as it is now; none once it expired, was deleted or was bought. */
async function read(scope: CartRequestScope, credential: CartCredential | null): Promise<Found> {
  if (credential === null) return NONE;
  try {
    const cart = await scope
      .api(credential.token)
      .getCart({ params: { cartId: credential.cartId } });
    return cart.status === 'completed' ? NONE : { cart, credential };
  } catch (error) {
    if (hasStatus(error, 404)) return NONE;
    throw error;
  }
}

async function add(
  scope: CartRequestScope,
  credential: CartCredential | null,
  line: z.output<typeof additionSchema>,
): Promise<Found> {
  if (credential !== null) {
    const { cartId, token } = credential;
    try {
      const cart = await scope.api(token).addCartLine({ params: { cartId }, body: line });
      return { cart, credential };
    } catch (error) {
      if (!hasStatus(error, 404) && !isCompleted(error)) throw error;
    }
  }
  const { token, ...cart } = await scope.api(null).createCart({ body: { lines: [line] } });
  return { cart, credential: { cartId: cart.id, token } };
}

/** Makes the change `body` asks for; `null` when it asks for nothing this action does. */
function changeOf(
  scope: CartRequestScope,
  action: Exclude<CartAction, 'read'>,
  body: unknown,
): ((credential: CartCredential | null) => Promise<Found>) | null {
  if (action === 'add') {
    const line = additionSchema.safeParse(body);
    return line.success ? (credential) => add(scope, credential, line.data) : null;
  }
  if (action === 'note') {
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) return null;
    const note = parsed.data.note.trim() === '' ? null : parsed.data.note;
    return async (credential) => {
      if (credential === null) return NONE;
      const { cartId, token } = credential;
      return {
        cart: await scope.api(token).updateCart({ params: { cartId }, body: { note } }),
        credential,
      };
    };
  }
  const parsed = changeSchema.safeParse(body);
  if (!parsed.success) return null;
  const { lineId, quantity } = parsed.data;
  return async (credential) => {
    if (credential === null) return NONE;
    const api = scope.api(credential.token);
    const params = { cartId: credential.cartId, lineId };
    return {
      cart:
        quantity === 0
          ? await api.removeCartLine({ params })
          : await api.updateCartLine({ params, body: { quantity } }),
      credential,
    };
  };
}

function answered(scope: CartRequestScope, found: Found, message: string | null): Response {
  const { secure, clock, currency, text } = scope;
  const { cart, credential } = found;
  const headers = new Headers({ 'cache-control': 'private, no-store' });
  if (cart !== null && credential !== null) {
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
  const credential = cartOfCookies(request.headers.get('cookie'), secure);
  try {
    if (action === 'read') return answered(scope, await read(scope, credential), null);
    const change = changeOf(scope, action, body);
    if (change === null) return plain(400);
    try {
      return answered(scope, await change(credential), null);
    } catch (error) {
      if (!isRefusal(error)) throw error;
      const now = await read(scope, credential);
      // The line was removed elsewhere, or the cart is gone: what was asked for is moot.
      const moot = hasStatus(error, 404) || isCompleted(error);
      return answered(scope, now, moot ? null : refusalText(error.problem, text.t));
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
  // The product form without JavaScript: the browser goes on to the cart's page.
  const answer = await respond(scope, action, additionOfForm(sent));
  const headers = new Headers({
    'cache-control': 'private, no-store',
    location: previewPath(CART_PAGE, text.previewToken),
  });
  for (const cookie of answer.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}
