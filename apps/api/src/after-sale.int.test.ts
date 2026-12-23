// After the sale (P4-WP9 Verify): HTTP into the API, the worker, a fake bank, and PostgreSQL and
// Valkey in containers. Orders are sent in parts with their tracking, and their money goes back
// through the provider or by hand: once, however often and however simultaneously it is asked for,
// and never more than was captured; the stock, the ledger, the customer's totals and the shopper's
// page follow.
import { randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
// The bank is of the test alone, and of no module's interface.
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';
import { PaymentMethods } from './modules/payments/index.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';

const { database } = inject('testServices');
const FAKE = { apiKey: 'api-key', webhookSecret: 'webhook-secret' };
const EVENTUALLY = { timeout: 20_000, interval: 200 };

type Body = Record<string, unknown>;

interface OrderBody extends Body {
  readonly id: string;
  readonly lines: readonly { readonly id: string }[];
  readonly refunds: readonly { readonly id: string; readonly status: string }[];
  readonly fulfillments: readonly { readonly id: string }[];
}

let harness: Harness;
let system: Pool;
let store: Merchant;
let key: string;
let card: string;
let cash: string;

function admin(method: string, path: string, body?: unknown, idempotencyKey = randomUUID()) {
  return harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers: { 'idempotency-key': idempotencyKey },
    ...(body === undefined ? {} : { body }),
  });
}

async function made(path: string, body: unknown): Promise<Body> {
  const reply = await admin('POST', path, body);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

async function shop(method: string, path: string, body?: unknown, token?: string): Promise<Body> {
  const reply = await harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(token === undefined ? {} : { [CART_TOKEN_HEADER]: token }),
    },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function uuid(prefix: Parameters<typeof decodeTypeId>[0], id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

async function rowsOf<T extends Body>(query: string, id: Uuid): Promise<T[]> {
  return (await system.query<T>(query, [id])).rows;
}

interface Bought {
  readonly id: string;
  readonly lineId: string;
  readonly variantId: string;
  readonly statusToken: string;
  readonly email: string;
  /** The payment at the bank; empty for cash. */
  readonly ref: string;
}

/** Two mugs of 10.00, untaxed, with free shipping: 20.00 in all, of five in stock. */
async function bought(how: 'card' | 'cash' = 'card'): Promise<Bought> {
  const created = await made('/products', {
    title: `Mug ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount: 1_000 }, inventoryTracked: true }],
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  await made('/inventory/adjustments', { reason: 'received', changes: [{ variantId, onHand: 5 }] });
  const cart = await shop('POST', '/carts', { lines: [{ variantId, quantity: 2 }] });
  const token = String(cart.token);
  const path = `/carts/${String(cart.id)}`;
  const email = `after-${randomUUID()}@example.com`;
  const shippingAddress = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    address1: 'Hauptstraße 1',
    city: 'Berlin',
    postalCode: '10115',
    countryCode: 'DE',
  };
  await shop('PATCH', path, { email, shippingAddress }, token);
  const rates = await shop('GET', `${path}/shipping-rates`, undefined, token);
  const [rate] = rates.rates as { code: string }[];
  await shop('PUT', `${path}/shipping-rate`, { code: rate?.code }, token);
  let ref = '';
  let body: Body = { paymentMethodId: cash };
  if (how === 'card') {
    const returnUrl = `http://${store.handle}.stores.localhost:3000/checkout/return`;
    const session = await shop(
      'POST',
      `${path}/payment-sessions`,
      { paymentMethodId: card, returnUrl },
      token,
    );
    const [row] = await rowsOf<{ ref: string }>(
      'SELECT provider_ref AS ref FROM tenant.payment_sessions WHERE id = $1',
      uuid(ID_PREFIXES.paymentSession, String(session.id)),
    );
    ref = row?.ref ?? '';
    fakeBank.pay(ref);
    body = { paymentSessionId: session.id };
  }
  const done = await shop('POST', `${path}/complete`, body, token);
  const { statusToken } = done.order as { statusToken: string };
  const listed = await admin('GET', `/orders?q=${encodeURIComponent(email)}`);
  const [found] = listed.body.data as { id: string }[];
  const id = String(found?.id);
  const order = await orderOf(id);
  return { id, lineId: String(order.lines[0]?.id), variantId, statusToken, email, ref };
}

async function orderOf(id: string): Promise<OrderBody> {
  return (await admin('GET', `/orders/${id}`)).body as OrderBody;
}

/** The order once its refunds are decided. */
function settled(id: string): Promise<OrderBody> {
  return vi.waitFor(async () => {
    const order = await orderOf(id);
    expect(order.refunds.map(({ status }) => status)).not.toContain('pending');
    return order;
  }, EVENTUALLY);
}

async function levelOf({ variantId }: Bought): Promise<Body> {
  const [row] = await rowsOf(
    'SELECT on_hand, committed FROM tenant.inventory_levels WHERE variant_id = $1',
    uuid(ID_PREFIXES.variant, variantId),
  );
  return row ?? {};
}

/** What the bank gave back of a payment. */
const givenBack = ({ ref }: Bought) =>
  [...(fakeBank.payments.get(ref)?.refunds.values() ?? [])].map(({ amount }) => amount.amount);

const refund = (
  { id, lineId }: Bought,
  { quantity = 0, amount = 0, method = 'provider', restock = true } = {},
  idempotencyKey = randomUUID(),
) =>
  admin(
    'POST',
    `/orders/${id}/refunds`,
    {
      lines: quantity === 0 ? [] : [{ lineId, quantity, restock }],
      amount: { amount },
      method,
      reason: 'returned',
      note: 'Between us',
    },
    idempotencyKey,
  );

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('after');
  key = String((await made('/publishable-keys', { name: 'Headless' })).key);
  const zone = await made('/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await made(`/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 0 },
  });
  const methods = harness.api.get(PaymentMethods, { strict: false });
  const created = await harness.api
    .get(UnitOfWork, { strict: false })
    .run({ storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } }, () =>
      methods.create(
        { storeId: store.storeUuid, currency: 'EUR' },
        { provider: 'fake', mode: 'test', displayName: 'Card', enabled: true, credentials: FAKE },
      ),
    );
  if (!created.ok) throw new Error(created.error.message);
  card = encodeTypeId(ID_PREFIXES.paymentProvider, created.value.id);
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
afterEach(() => {
  fakeBank.online = true;
});

describe('sending an order (FUL-002; journey J5)', () => {
  it('goes out in parts, and the shopper’s page says where each is', async () => {
    const order = await bought();
    const path = `/orders/${order.id}/fulfillments`;
    const first = {
      lines: [{ lineId: order.lineId, quantity: 1 }],
      trackingCompany: 'DHL',
      trackingNumber: '1Z',
    };
    const once = randomUUID();

    const replies = [
      await admin('POST', path, first, once),
      await admin('POST', path, first, once),
    ];

    for (const reply of replies) {
      expect(reply.status, reply.text).toBe(201);
      expect(reply.body).toMatchObject({
        fulfillmentStatus: 'partially_fulfilled',
        fulfillments: [{ status: 'shipped', trackingNumber: '1Z', lines: [{ quantity: 1 }] }],
        lines: [{ fulfilledQuantity: 1, fulfillableQuantity: 1 }],
      });
    }
    expect(await levelOf(order)).toEqual({ on_hand: 4, committed: 1 });

    const fulfillmentId = String((await orderOf(order.id)).fulfillments[0]?.id);
    const tracked = await admin('PATCH', `${path}/${fulfillmentId}`, {
      trackingUrl: 'https://post.example/1Z',
    });
    expect(tracked.status, tracked.text).toBe(200);
    expect(await shop('GET', `/orders/${order.statusToken}`)).toMatchObject({
      fulfillmentStatus: 'partially_fulfilled',
      fulfillments: [
        {
          trackingCompany: 'DHL',
          trackingNumber: '1Z',
          trackingUrl: 'https://post.example/1Z',
          lines: [{ quantity: 1 }],
        },
      ],
    });

    const rest = { lines: [{ lineId: order.lineId, quantity: 1 }] };
    const both = await Promise.all([1, 2].map(() => admin('POST', path, rest)));
    expect(both.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    expect(await levelOf(order)).toEqual({ on_hand: 3, committed: 0 });
    const last = await orderOf(order.id);
    expect(last).toMatchObject({ fulfillmentStatus: 'fulfilled' });
    expect(last.actions).not.toContain('fulfill');

    const events = await rowsOf<{ type: string }>(
      `SELECT type FROM platform.outbox_events
        WHERE aggregate_id = $1 AND type IN ('order.fulfilled', 'fulfillment.updated')
        ORDER BY id`,
      uuid(ID_PREFIXES.order, order.id),
    );
    expect(events.map(({ type }) => type)).toEqual([
      'order.fulfilled',
      'fulfillment.updated',
      'order.fulfilled',
    ]);
  });

  it('knows no shipment of another order', async () => {
    const [one, other] = [await bought(), await bought()];
    const sent = await admin('POST', `/orders/${one.id}/fulfillments`, {
      lines: [{ lineId: one.lineId, quantity: 1 }],
    });
    const [fulfillment] = (sent.body as OrderBody).fulfillments;

    const path = `/orders/${other.id}/fulfillments`;
    const stolen = await admin('PATCH', `${path}/${String(fulfillment?.id)}`, {
      trackingNumber: 'X',
    });
    expect(stolen.status).toBe(404);
    const foreign = { lines: [{ lineId: one.lineId, quantity: 1 }] };
    expect((await admin('POST', path, foreign)).status).toBe(422);
  });
});

describe('giving money back (PAY-004; journey J6)', () => {
  it('sends a part through the provider, with the stock, the ledger and the totals', async () => {
    const order = await bought();
    const preview = await admin('POST', `/orders/${order.id}/refunds/calculate`, {
      lines: [{ lineId: order.lineId, quantity: 1 }],
    });
    expect(preview.status, preview.text).toBe(200);
    expect(preview.body).toMatchObject({
      suggested: { amount: 1_000 },
      maximum: { amount: 2_000 },
      provider: { refunds: 'any', reason: null },
    });
    const once = randomUUID();

    for (let time = 0; time < 2; time += 1) {
      const asked = await refund(order, { quantity: 1, amount: 1_000 }, once);
      expect(asked.status, asked.text).toBe(201);
      expect(asked.body).toMatchObject({ refunds: [{ status: 'pending', method: 'provider' }] });
    }

    const after = await settled(order.id);
    expect(after).toMatchObject({
      financialStatus: 'partially_refunded',
      totals: { refunded: { amount: 1_000 } },
      refunds: [{ status: 'succeeded', amount: { amount: 1_000 }, errorCode: null }],
      lines: [{ refundedQuantity: 1, fulfillableQuantity: 1 }],
    });
    expect((after.transactions as Body[]).map(({ kind }) => kind)).toEqual([
      'authorization',
      'capture',
      'refund',
    ]);
    expect(givenBack(order)).toEqual([1_000]);
    expect(await levelOf(order)).toEqual({ on_hand: 5, committed: 1 });
    const [ledger] = await rowsOf(
      `SELECT parent.kind, refund.order_id IS NOT NULL AS owned
         FROM tenant.transactions refund
         JOIN tenant.transactions parent ON parent.id = refund.parent_id
        WHERE refund.kind = 'refund' AND refund.order_id = $1`,
      uuid(ID_PREFIXES.order, order.id),
    );
    expect(ledger).toEqual({ kind: 'capture', owned: true });

    const page = await shop('GET', `/orders/${order.statusToken}`);
    expect(page).toMatchObject({ totals: { refunded: { amount: 1_000 } } });
    expect(JSON.stringify(page)).not.toContain('Between us');
    const { body } = await admin('GET', `/orders/${order.id}/events`);
    expect((body.data as Body[])[0]).toMatchObject({
      type: 'refunded',
      message: 'Between us',
      data: { amount: { amount: 1_000, currency: 'EUR' }, refundMethod: 'provider' },
      actor: { type: 'user' },
    });
  });

  it('of several at the same moment, makes one, and never more than was captured', async () => {
    const order = await bought();

    const replies = await Promise.all(
      ['provider', 'provider', 'manual', 'manual'].map((method) =>
        refund(order, { amount: 1_500, method }),
      ),
    );

    expect(replies.filter(({ status }) => status === 201)).toHaveLength(1);
    const { totals } = await settled(order.id);
    expect(totals).toMatchObject({ refunded: { amount: 1_500 } });
    const more = await refund(order, { amount: 501 });
    expect(more.status).toBe(422);
    expect(more.body).toMatchObject({ errors: [{ path: 'amount', code: 'above_maximum' }] });
    expect((await refund(order, { amount: 500, method: 'manual' })).body).toMatchObject({
      financialStatus: 'refunded',
    });
    expect((await refund(order, { amount: 1 })).status).toBe(409);
  });

  it('waits for a provider that is away, and pays once when it is back', async () => {
    const order = await bought();
    fakeBank.online = false;
    const { calls } = fakeBank;
    expect((await refund(order, { amount: 2_000 })).status).toBe(201);
    await vi.waitFor(() => {
      expect(fakeBank.calls).toBeGreaterThan(calls);
    }, EVENTUALLY);
    expect(await orderOf(order.id)).toMatchObject({
      financialStatus: 'paid',
      refunds: [{ status: 'pending' }],
    });

    fakeBank.online = true;

    expect(await settled(order.id)).toMatchObject({ financialStatus: 'refunded' });
    expect(givenBack(order)).toEqual([2_000]);
  });

  it('says that the provider refused, and lets staff pay it back another way', async () => {
    const order = await bought();
    // Given back in the provider's own dashboard.
    const payment = fakeBank.payments.get(order.ref);
    if (payment === undefined) throw new Error('No payment');
    payment.refunds.set('dashboard', { ref: 'elsewhere', amount: payment.amount });

    expect((await refund(order, { quantity: 1, amount: 1_000 })).status).toBe(201);

    expect(await settled(order.id)).toMatchObject({
      financialStatus: 'paid',
      totals: { refunded: { amount: 0 } },
      lines: [{ refundedQuantity: 0 }],
      refunds: [{ status: 'failed', errorCode: 'already_refunded' }],
    });
    expect(await levelOf(order)).toEqual({ on_hand: 5, committed: 2 });
    const byHand = await refund(order, { quantity: 1, amount: 1_000, method: 'manual' });
    expect(byHand.body).toMatchObject({ financialStatus: 'partially_refunded' });
  });

  it('of cash is recorded, also after cancelling, and goods come back on the shelf', async () => {
    const order = await bought('cash');
    expect((await refund(order, { amount: 1, method: 'manual' })).status).toBe(409);
    await admin('POST', `/orders/${order.id}/mark-paid`);
    await admin('POST', `/orders/${order.id}/fulfillments`, {
      lines: [{ lineId: order.lineId, quantity: 1 }],
    });
    expect((await refund(order, { amount: 2_000 })).body).toMatchObject({
      code: 'conflict',
      meta: { reason: 'manual_payment' },
    });
    const returned = await refund(order, { quantity: 2, amount: 1_800, method: 'manual' });
    expect(returned.body).toMatchObject({ fulfillmentStatus: 'fulfilled' });
    // One was sent and came back; the other never left.
    expect(await levelOf(order)).toEqual({ on_hand: 5, committed: 0 });
    const kinds = await rowsOf<{ kind: string }>(
      `SELECT kind FROM tenant.inventory_movements WHERE reference_id = $1 ORDER BY id`,
      uuid(ID_PREFIXES.order, order.id),
    );
    expect(kinds.map(({ kind }) => kind)).toEqual(['sale', 'fulfillment', 'cancel', 'restock']);

    await vi.waitFor(async () => {
      const { rows } = await system.query<Body>(
        `SELECT total_spent_amount::int AS spent FROM tenant.customers WHERE email = $1`,
        [order.email],
      );
      expect(rows).toEqual([{ spent: 200 }]);
    }, EVENTUALLY);
  });

  it('leaves records nobody can rewrite', async () => {
    const order = await bought('cash');
    await admin('POST', `/orders/${order.id}/mark-paid`);
    await refund(order, { quantity: 1, amount: 100, method: 'manual' });
    const runtime = new Pool({ connectionString: database.runtime });
    try {
      for (const statement of [
        'UPDATE tenant.refunds SET amount = 1',
        'DELETE FROM tenant.refunds',
        'UPDATE tenant.refund_lines SET quantity = 1',
        'DELETE FROM tenant.fulfillments',
        'UPDATE tenant.fulfillment_lines SET quantity = 1',
      ]) {
        await expect(runtime.query(statement), statement).rejects.toMatchObject({ code: '42501' });
      }
    } finally {
      await runtime.end();
    }
  });
});
