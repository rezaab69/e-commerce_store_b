// Orders end to end (P4-WP8 Verify): HTTP into the API and the worker, with PostgreSQL and Valkey in
// containers. An order's totals are the engine's for the completed cart; cancelling releases its
// stock once; staff find, tag, comment, archive and mark as paid, and every change is on the
// timeline with its author; what customers' orders add up to follows; shoppers see their own.
import { randomUUID } from 'node:crypto';

import {
  CART_TOKEN_HEADER,
  CUSTOMER_TOKEN_HEADER,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import {
  type Harness,
  type Merchant,
  type Person,
  startHarness,
} from '../../../test/api-harness.ts';

const { database } = inject('testServices');

type Body = Record<string, unknown>;

interface Cart extends Body {
  readonly id: string;
  readonly token: string;
  readonly totals: Record<string, { readonly amount: number; readonly currency: string }>;
}

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};

let harness: Harness;
let system: Pool;
let store: Merchant;
let support: Person;
let key: string;
let cash: string;
let shippingRate: string;

function admin(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers,
    ...(body === undefined ? {} : { body }),
  });
}

async function made(path: string, body: unknown): Promise<Body> {
  const reply = await admin('POST', path, body);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function act(orderId: string, action: string, body?: unknown, idempotencyKey = randomUUID()) {
  return admin('POST', `/orders/${orderId}/${action}`, body, { 'idempotency-key': idempotencyKey });
}

function shop(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: key, ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

function uuid(prefix: Parameters<typeof decodeTypeId>[0], id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

async function variant(amount: number, onHand: number): Promise<string> {
  const created = await made('/products', {
    title: `Mug ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount }, inventoryTracked: true }],
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  await made('/inventory/adjustments', { reason: 'received', changes: [{ variantId, onHand }] });
  return variantId;
}

async function levelOf(variantId: string) {
  const { rows } = await system.query(
    `SELECT on_hand, committed, reserved FROM tenant.inventory_levels WHERE variant_id = $1`,
    [uuid(ID_PREFIXES.variant, variantId)],
  );
  return rows[0] as Body;
}

interface Bought {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly statusToken: string;
  /** The cart's totals just before it became the order: the engine's. */
  readonly totals: Cart['totals'];
}

/** An order paid in cash on delivery: it waits for its payment. */
async function bought(
  variantId: string,
  {
    quantity = 1,
    email = `shopper-${randomUUID()}@example.com`,
    lastName = 'Lovelace',
    code = '',
  } = {},
): Promise<Bought> {
  const created = await shop('POST', '/carts', { lines: [{ variantId, quantity }] });
  expect(created.status, created.text).toBe(201);
  const { id, token } = created.body as Cart;
  const call = async (method: string, path: string, body: unknown) => {
    const reply = await shop(method, `/carts/${id}${path}`, body, { [CART_TOKEN_HEADER]: token });
    expect(reply.status, reply.text).toBe(200);
    return reply.body;
  };
  await call('PATCH', '', { email, shippingAddress: { ...ADDRESS, lastName } });
  if (code !== '') await call('POST', '/discount-codes', { code });
  const cart = (await call('PUT', '/shipping-rate', { code: shippingRate })) as Cart;
  const done = await call('POST', '/complete', { paymentMethodId: cash });
  const { name, statusToken } = done.order as { name: string; statusToken: string };
  const { rows } = await system.query<{ id: Uuid }>(
    `SELECT id FROM tenant.orders WHERE store_id = $1 AND name = $2`,
    [store.storeUuid, name],
  );
  const list = await admin('GET', `/orders?q=${encodeURIComponent(email)}`);
  const found = (list.body.data as { id: string; name: string }[]).find((it) => it.name === name);
  if (found === undefined) throw new Error(list.text);
  expect(uuid(ID_PREFIXES.order, found.id)).toBe(rows[0]?.id);
  return { id: found.id, name, email, statusToken, totals: cart.totals };
}

const namesOf = (reply: { body: Body }) =>
  (reply.body.data as { name: string }[]).map(({ name }) => name);

const typesOf = async (orderId: string) =>
  ((await admin('GET', `/orders/${orderId}/events`)).body.data as { type: string }[]).map(
    ({ type }) => type,
  );

async function customerOf(email: string): Promise<Body> {
  const { rows } = await system.query<Body>(
    `SELECT orders_count, total_spent_amount::int AS spent, last_order_at, version
       FROM tenant.customers WHERE store_id = $1 AND email = $2`,
    [store.storeUuid, email],
  );
  return rows[0] ?? {};
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('orders');
  support = await harness.staff(store, 'analyst');
  key = String((await made('/publishable-keys', { name: 'Headless' })).key);
  const zone = await made('/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  const rate = await made(`/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 490 },
  });
  shippingRate = uuid(ID_PREFIXES.shippingRate, String(rate.id));
  await made('/taxes/rates', { countryCode: 'DE', name: 'MwSt', rate: '0.19' });
  await made('/discounts', { code: 'TEN', value: { kind: 'percentage', percentageBps: 1_000 } });
  const method = await made('/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    enabled: true,
  });
  cash = String(method.id);
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('an order holds what the engine computed (P4-WP8 Verify, ORD-002, TAX-003)', () => {
  it('for the completed cart, with its discount, shipping and taxes', async () => {
    const order = await bought(await variant(1_999, 5), { quantity: 3, code: 'TEN' });
    const { body } = await admin('GET', `/orders/${order.id}`);
    const totals = body.totals as Cart['totals'];

    // 59.97 less 10%, 4.90 of shipping, 19% on the goods.
    expect(order.totals).toMatchObject({
      subtotal: { amount: 5_997 },
      discountTotal: { amount: 600 },
      shippingTotal: { amount: 490 },
      taxTotal: { amount: 1_025 },
      total: { amount: 6_912, currency: 'EUR' },
    });
    for (const part of ['subtotal', 'discountTotal', 'shippingTotal', 'taxTotal', 'total']) {
      expect(totals[part], part).toEqual(order.totals[part]);
    }
    expect(body).toMatchObject({
      name: order.name,
      status: 'open',
      financialStatus: 'pending',
      fulfillmentStatus: 'unfulfilled',
      customerName: 'Ada Lovelace',
      itemCount: 3,
      taxes: [{ title: 'MwSt', rate: '19', amount: { amount: 1_025 } }],
      lines: [{ quantity: 3, taxes: [{ title: 'MwSt', amount: { amount: 1_025 } }] }],
      transactions: [],
      actions: ['cancel', 'archive', 'mark_paid', 'fulfill'],
      version: 1,
    });
  });
});

describe('cancelling (P4-WP8 Verify, ORD-003)', () => {
  it('releases the stock to be sold again, once, whatever is asked twice', async () => {
    const variantId = await variant(1_000, 5);
    const order = await bought(variantId, { quantity: 2 });
    expect(await levelOf(variantId)).toEqual({ on_hand: 5, committed: 2, reserved: 0 });
    const how = { reason: 'customer', restock: true, note: 'Called us' };

    const again = randomUUID();
    const replies = [
      await act(order.id, 'cancel', how, again),
      await act(order.id, 'cancel', how, again),
    ];

    for (const reply of replies) {
      expect(reply.status, reply.text).toBe(200);
      expect(reply.body).toMatchObject({
        status: 'cancelled',
        financialStatus: 'voided',
        cancelReason: 'customer',
        actions: [],
        version: 2,
      });
    }
    expect((await act(order.id, 'cancel', how)).status).toBe(409);
    expect(await levelOf(variantId)).toEqual({ on_hand: 5, committed: 0, reserved: 0 });
    const { body } = await admin('GET', `/orders/${order.id}/events`);
    expect(body.data).toMatchObject([
      {
        type: 'cancelled',
        message: 'Called us',
        data: { reason: 'customer', restocked: true },
        actor: { type: 'user', name: expect.any(String) as unknown },
      },
      { type: 'placed' },
    ]);
    const page = await shop('GET', `/orders/${order.statusToken}`);
    expect(page.body).toMatchObject({ status: 'cancelled' });
    expect(page.text).not.toContain('Called us');
  });

  it('of two at the same moment, one', async () => {
    const variantId = await variant(1_000, 5);
    const order = await bought(variantId, { quantity: 2 });
    const how = { reason: 'other', restock: true, note: '' };

    const replies = await Promise.all([1, 2, 3].map(() => act(order.id, 'cancel', how)));

    expect(replies.map(({ status }) => status).toSorted()).toEqual([200, 409, 409]);
    expect(await levelOf(variantId)).toEqual({ on_hand: 5, committed: 0, reserved: 0 });
  });

  it('without restocking, the units leave the store', async () => {
    const variantId = await variant(1_000, 5);
    const order = await bought(variantId, { quantity: 2 });

    await act(order.id, 'cancel', { reason: 'fraud', restock: false, note: '' });

    expect(await levelOf(variantId)).toEqual({ on_hand: 3, committed: 0, reserved: 0 });
  });
});

describe('a payment received outside the platform', () => {
  it('is in the ledger, and the shopper sees the order as paid', async () => {
    const order = await bought(await variant(1_000, 5));

    const paid = await act(order.id, 'mark-paid');

    expect(paid.status, paid.text).toBe(200);
    expect(paid.body).toMatchObject({
      financialStatus: 'paid',
      transactions: [
        {
          kind: 'sale',
          status: 'success',
          amount: order.totals.total,
          provider: 'cash_on_delivery',
          providerRef: '',
        },
      ],
      actions: ['cancel', 'archive', 'fulfill', 'refund'],
    });
    expect((await act(order.id, 'mark-paid')).status).toBe(409);
    expect((await shop('GET', `/orders/${order.statusToken}`)).body).toMatchObject({
      financialStatus: 'paid',
    });
    // What was paid stays paid when the order is cancelled, until it is refunded.
    const cancelled = await act(order.id, 'cancel', {
      reason: 'customer',
      restock: true,
      note: '',
    });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', financialStatus: 'paid' });
  });
});

describe('disputes that staff record (PAY-010)', () => {
  it('are of what was paid, move no money, and are on the timeline', async () => {
    const order = await bought(await variant(1_000, 5));
    const total = order.totals.total?.amount ?? 0;
    const dispute = { reason: 'not_received', amount: { amount: total } };
    expect((await act(order.id, 'disputes', dispute)).body).toMatchObject({
      code: 'conflict',
      meta: { reason: 'not_paid' },
    });
    await act(order.id, 'mark-paid');
    expect(
      (await act(order.id, 'disputes', { ...dispute, amount: { amount: total + 1 } })).status,
    ).toBe(422);

    // Sent twice under one key, as a browser does whose answer was lost.
    const key = randomUUID();
    const recorded = await act(order.id, 'disputes', dispute, key);
    expect(recorded.status, recorded.text).toBeLessThan(300);
    expect((await act(order.id, 'disputes', dispute, key)).body).toEqual(recorded.body);
    expect(recorded.body).toMatchObject({
      financialStatus: 'paid',
      risk: null,
      disputes: [
        { status: 'needs_response', reason: 'not_received', byHand: true, closedAt: null },
      ],
    });
    expect(recorded.body.transactions).toHaveLength(1);

    const [{ id: disputeId }] = recorded.body.disputes as [{ id: string }];
    const lost = await admin('PATCH', `/orders/${order.id}/disputes/${disputeId}`, {
      status: 'lost',
    });
    expect(lost.status, lost.text).toBe(200);
    expect(lost.body).toMatchObject({
      financialStatus: 'paid',
      disputes: [{ id: disputeId, status: 'lost', closedAt: expect.any(String) as unknown }],
    });
    const { body: timeline } = await admin('GET', `/orders/${order.id}/events`);
    expect((timeline.data as unknown[]).slice(0, 2)).toMatchObject([
      { type: 'dispute_changed', data: { disputeStatus: 'lost' } },
      { type: 'dispute_opened', data: { disputeStatus: 'needs_response' } },
    ]);

    // Another order has nothing to do with it.
    const other = await bought(await variant(1_000, 5));
    expect((await admin('GET', `/orders/${other.id}`)).body).toMatchObject({ disputes: [] });
    expect(
      (await admin('PATCH', `/orders/${other.id}/disputes/${disputeId}`, { status: 'won' })).status,
    ).toBe(404);
  });
});

describe('working with orders (ORD-001, ORD-005)', () => {
  it('finds them by number, email and name, and by their statuses, tag and time', async () => {
    const variantId = await variant(1_000, 20);
    const lastName = `Zuse${randomUUID().slice(0, 6)}`;
    const first = await bought(variantId, { lastName });
    const second = await bought(variantId, { lastName });
    const third = await bought(variantId, { lastName, quantity: 3 });
    await act(second.id, 'mark-paid');
    await act(third.id, 'archive');
    await admin(
      'PATCH',
      `/orders/${first.id}`,
      { tags: ['Gift', '100%'] },
      { 'if-match': etagOf(1) },
    );
    const find = async (query: string) =>
      namesOf(await admin('GET', `/orders?q=${lastName.toLowerCase()}&${query}`));

    expect(await find('')).toEqual([third.name, second.name, first.name]);
    const listed = await admin('GET', `/orders?q=${lastName}`);
    expect(listed.body.data).toMatchObject([
      { itemCount: 3, total: third.totals.total },
      { itemCount: 1, total: second.totals.total },
      { itemCount: 1, total: first.totals.total },
    ]);
    expect(await find('sort=placedAt')).toEqual([first.name, second.name, third.name]);
    expect(await find('financialStatus=paid')).toEqual([second.name]);
    expect(await find('status=archived')).toEqual([third.name]);
    expect(await find('status=open&fulfillmentStatus=unfulfilled')).toHaveLength(2);
    expect(await find('tag=gift')).toEqual([first.name]);
    expect(await find(`placedAt[gte]=2100-01-01T00:00:00.000Z`)).toEqual([]);
    expect(namesOf(await admin('GET', `/orders?q=${encodeURIComponent(first.name)}`))).toContain(
      first.name,
    );
    expect(namesOf(await admin('GET', `/orders?q=${second.email}`))).toEqual([second.name]);
    // What `LIKE` gives a meaning is only text here.
    expect(namesOf(await admin('GET', '/orders?q=%25'))).toEqual([]);

    const page = await admin('GET', `/orders?q=${lastName}&limit=2`);
    const next = (page.body.page as { nextCursor: string }).nextCursor;
    expect(namesOf(page)).toEqual([third.name, second.name]);
    expect(
      namesOf(
        await admin('GET', `/orders?q=${lastName}&limit=2&cursor=${encodeURIComponent(next)}`),
      ),
    ).toEqual([first.name]);
  });

  it('keeps every change on the timeline, page by page, and refuses a stale one', async () => {
    const order = await bought(await variant(1_000, 5));
    const tagged = await admin(
      'PATCH',
      `/orders/${order.id}`,
      { tags: ['vip'] },
      { 'if-match': etagOf(1) },
    );
    expect(tagged.body).toMatchObject({ tags: ['vip'], version: 2 });
    const stale = await admin(
      'PATCH',
      `/orders/${order.id}`,
      { tags: [] },
      { 'if-match': etagOf(1) },
    );
    expect(stale.status).toBe(412);
    expect((await act(order.id, 'events', { message: 'Call first' })).status).toBe(201);
    await act(order.id, 'archive');
    await act(order.id, 'unarchive');

    expect(await typesOf(order.id)).toEqual([
      'unarchived',
      'archived',
      'comment',
      'tags_changed',
      'placed',
    ]);
    const page = await admin('GET', `/orders/${order.id}/events?limit=2`);
    const cursor = (page.body.page as { nextCursor: string }).nextCursor;
    const rest = await admin(
      'GET',
      `/orders/${order.id}/events?limit=10&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(rest.body.data).toHaveLength(3);
  });

  it('lets an analyst read but not act', async () => {
    const order = await bought(await variant(1_000, 5));
    const as = (method: string, path: string, body?: unknown) =>
      harness.call(method, `/admin/v1/stores/${store.storeId}/orders/${order.id}${path}`, {
        cookie: support.cookie,
        headers: { 'idempotency-key': randomUUID() },
        ...(body === undefined ? {} : { body }),
      });

    expect((await as('GET', '')).status).toBe(200);
    expect((await as('POST', '/archive')).status).toBe(403);
  });
});

describe('what a customer’s orders add up to (P4.8.6, CUS-001)', () => {
  it('follows placing, paying and cancelling, and leaves the customer’s version alone', async () => {
    const variantId = await variant(1_000, 20);
    const email = `regular-${randomUUID()}@example.com`;
    const first = await bought(variantId, { email });
    const second = await bought(variantId, { email });
    const total = first.totals.total?.amount;
    const become = (expected: Body) =>
      vi.waitFor(async () => {
        expect(await customerOf(email)).toMatchObject(expected);
      }, 20_000);

    await become({ orders_count: 2, spent: 0 });
    const { version, last_order_at: last } = await customerOf(email);
    await act(first.id, 'mark-paid');
    await become({ orders_count: 2, spent: total });
    await act(second.id, 'cancel', { reason: 'customer', restock: true, note: '' });
    await become({ orders_count: 1, spent: total, version });
    expect((await customerOf(email)).last_order_at).not.toEqual(last);
  });
});

describe('a shopper’s own orders (SFR-009)', () => {
  it('are listed to them alone, each with the way to its page', async () => {
    const variantId = await variant(1_000, 20);
    const email = `own-${randomUUID()}@example.com`;
    const orders = [await bought(variantId, { email }), await bought(variantId, { email })];
    await bought(variantId);
    const before = harness.sent.length;
    await shop('POST', '/customers/auth/code', { email });
    const code = await vi.waitFor(() => {
      const mail = harness.sent.slice(before).find(({ to }) => to === email);
      const digits = /^\d{6}/.exec(mail?.subject ?? '')?.[0];
      if (digits === undefined) throw new Error('No code yet');
      return digits;
    }, 20_000);
    const { body } = await shop('POST', '/customers/auth/verify', { email, code });
    const session = { [CUSTOMER_TOKEN_HEADER]: String(body.token) };

    const own = await shop('GET', '/customers/me/orders', undefined, session);

    expect(own.status, own.text).toBe(200);
    expect(own.body.data).toMatchObject(
      orders.toReversed().map(({ name, statusToken, totals }) => ({
        name,
        statusToken,
        deliveryMethod: 'shipping',
        total: totals.total,
      })),
    );
    expect((await shop('GET', '/customers/me/orders')).status).toBe(401);
  });
});
