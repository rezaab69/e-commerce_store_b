// The store's own endpoints for measuring visits and for the visitor's choice about it (P6-WP4,
// P6-WP5; storefront §15): first-party, from pages of the store only. A view that cannot be recorded
// is nobody's concern but the log's.
import type { StorefrontOrder } from '@sb/contracts';
import { decimalAmount, isCurrencyCode, money } from '@sb/core';
import { z } from 'zod';

import type { EventsApi } from '../data/events-api.ts';
import { bodyOf, parsedJson } from '../render/request-body.ts';
import { QUESTION_VERSION } from '../tracking/consent.ts';
import type { CommerceEvent } from '../tracking/commerce-events.ts';
import { clearedCookie, cookieValue, setCookie } from './cookies.ts';
import { isSameOrigin } from './same-origin.ts';

/** An address, the one before, and a campaign, at their longest. */
const MAX_BODY_BYTES = 4 * 1_024;

const NO_STORE = { 'cache-control': 'private, no-store' };
const empty = (status: number, headers: HeadersInit = NO_STORE) =>
  new Response(null, { status, headers });

const word = z.string().max(100).optional();

const viewSchema = z.strictObject({
  type: z.enum(['page_view', 'product_view']),
  path: z.string().startsWith('/').max(1_000),
  referrer: z.string().max(500).optional(),
  campaign: z
    .strictObject({
      source: word,
      medium: word,
      campaign: word,
      term: word,
      content: word,
      clickFrom: z.enum(['google', 'facebook', 'tiktok', 'bing']).optional(),
    })
    .optional(),
  productId: z.string().max(100).optional(),
});

const choiceSchema = z.strictObject({
  id: z.uuid(),
  analytics: z.boolean(),
  marketing: z.boolean(),
  region: z.enum(['opt_in', 'opt_out']),
});

export interface TrackingScope {
  readonly request: Request;
  readonly api: Pick<EventsApi, 'recordStorefrontEvent' | 'recordConsent'>;
  readonly onFailure: (error: unknown) => void;
}

/** What a page of the store posted; a response when it is none. */
async function posted<T>(request: Request, schema: z.ZodType<T>): Promise<T | Response> {
  if (!isSameOrigin(request.headers)) return empty(403);
  const sent = await bodyOf(request, MAX_BODY_BYTES);
  if (sent === null) return empty(413);
  const parsed = schema.safeParse(parsedJson(sent));
  return parsed.success ? parsed.data : empty(400);
}

export async function visitResponse({ request, api, onFailure }: TrackingScope): Promise<Response> {
  const view = await posted(request, viewSchema);
  if (view instanceof Response) return view;
  try {
    await api.recordStorefrontEvent({ body: view });
  } catch (error) {
    onFailure(error);
  }
  return empty(204);
}

export async function consentResponse({
  request,
  api,
  onFailure,
}: TrackingScope): Promise<Response> {
  const choice = await posted(request, choiceSchema);
  if (choice instanceof Response) return choice;
  const { id, ...rest } = choice;
  try {
    await api.recordConsent({ body: { ...rest, consentId: id, version: QUESTION_VERSION } });
  } catch (error) {
    onFailure(error);
    return empty(503);
  }
  return empty(204);
}

type Order = z.output<typeof StorefrontOrder>;

/** Leads the order's page to tell pixels of the purchase, once (`tracking/order-pixels.tsx`). */
const purchaseCookie = (secure: boolean) => ({ name: 'sb_purchase', secure });
const PURCHASE_MS = 10 * 60 * 1_000;

export const keptPurchase = (statusToken: string, now: Date, secure: boolean): string =>
  setCookie(purchaseCookie(secure), statusToken, {
    now,
    expiresAt: new Date(now.getTime() + PURCHASE_MS),
  });

export const purchaseOf = (cookies: string | null, secure: boolean): string | null =>
  cookieValue(cookies, purchaseCookie(secure));

/** The purchase as pixels want it: amounts in whole units, and nothing of who bought it. */
function purchaseEvent({ name, lines, totals }: Order): CommerceEvent {
  const whole = ({ amount, currency }: Order['totals']['total']) =>
    isCurrencyCode(currency) ? Number(decimalAmount(money(amount, currency))) : undefined;
  return {
    type: 'purchase',
    orderId: name,
    currency: totals.total.currency,
    value: whole(totals.total),
    items: lines.map(({ variantId, title, variantTitle, quantity, unitPrice }) => ({
      id: variantId ?? title,
      name: title,
      variant: variantTitle === '' ? undefined : variantTitle,
      price: whole(unitPrice),
      quantity,
    })),
  };
}

export async function purchaseResponse({
  request,
  secure,
  order,
  onFailure,
}: {
  readonly request: Request;
  readonly secure: boolean;
  readonly order: (statusToken: string) => Promise<Order>;
  readonly onFailure: (error: unknown) => void;
}): Promise<Response> {
  if (!isSameOrigin(request.headers)) return empty(403);
  const token = purchaseOf(request.headers.get('cookie'), secure);
  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- asks whether a token was sent, not which
  if (token === null) return empty(204);
  // Once: a reload of the order's page tells it no more.
  const headers = { ...NO_STORE, 'set-cookie': clearedCookie(purchaseCookie(secure)) };
  try {
    const placed = await order(token);
    // Money of a sandbox is no purchase.
    if (placed.test) return empty(204, headers);
    return Response.json(purchaseEvent(placed), { headers });
  } catch (error) {
    onFailure(error);
    return empty(204, headers);
  }
}
