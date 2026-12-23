// The checkout end to end (P4-WP7 Verify): HTTP into the API with PostgreSQL and Valkey in
// containers, a fake bank, and the worker. A guest pays and gets one order, however the platform
// learns of the payment and however often; what fails leaves an open cart, free stock and a free
// discount; two shoppers cannot buy the last unit.
import { randomUUID } from 'node:crypto';

import {
  CART_TOKEN_HEADER,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
  STOREFRONT_ORDER_ROUTES,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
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
import { apiFetch } from '../test/contract-check.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';
import type { StoreContext } from './runtime/tenant/store-context.ts';
import { CartLocks } from './modules/cart/index.ts';
import { PaymentMethods } from './modules/payments/index.ts';
// The bank is of the test alone, and of no module's interface.
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';
import { CompleteCheckout } from './modules/checkout/application/completing.ts';

const { database } = inject('testServices');
const FAKE = { apiKey: 'api-key', webhookSecret: 'webhook-secret' };

type Body = Record<string, unknown>;

interface CartBody extends Body {
  readonly id: string;
  readonly token: string;
  readonly status: string;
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
let context: StoreContext;
let key: string;
let card: string;
let cash: string;
let shippingRate: string;

async function admin(method: string, path: string, body?: unknown, version?: unknown) {
  const reply = await harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function shop(method: string, path: string, cart: CartBody | null, body?: unknown) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(cart === null ? {} : { [CART_TOKEN_HEADER]: cart.token }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function variant(amount: number, onHand?: number, details: object = {}): Promise<string> {
  const created = await admin('POST', '/products', {
    title: `Mug ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount }, inventoryTracked: onHand !== undefined, ...details }],
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  if (onHand !== undefined) {
    await admin('POST', '/inventory/adjustments', {
      reason: 'received',
      changes: [{ variantId, onHand }],
    });
  }
  return variantId;
}

/** A cart with everything the checkout asks for. */
async function readyCart(variantId: string, quantity = 1, email = 'ada@example.test') {
  const created = await shop('POST', '/carts', null, { lines: [{ variantId, quantity }] });
  expect(created.status, created.text).toBe(201);
  const cart = created.body as CartBody;
  const contact = await shop('PATCH', `/carts/${cart.id}`, cart, {
    email,
    shippingAddress: ADDRESS,
  });
  expect(contact.status, contact.text).toBe(200);
  const rated = await shop('PUT', `/carts/${cart.id}/shipping-rate`, cart, { code: shippingRate });
  expect(rated.status, rated.text).toBe(200);
  return { ...(rated.body as CartBody), token: cart.token };
}

function pay(cart: CartBody, body: object = {}) {
  return shop('POST', `/carts/${cart.id}/payment-sessions`, cart, {
    paymentMethodId: card,
    returnUrl: `http://${store.handle}.stores.localhost:3000/checkout/return`,
    ...body,
  });
}

async function started(cart: CartBody): Promise<{ readonly id: string; readonly ref: string }> {
  const session = await pay(cart);
  expect(session.status, session.text).toBe(201);
  return { id: String(session.body.id), ref: await refOf(String(session.body.id)) };
}

function complete(cart: CartBody, body: object) {
  return shop('POST', `/carts/${cart.id}/complete`, cart, body);
}

function uuid(prefix: Parameters<typeof decodeTypeId>[0], id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

async function refOf(sessionId: string): Promise<string> {
  const { rows } = await system.query<{ ref: string }>(
    'SELECT provider_ref AS ref FROM tenant.payment_sessions WHERE id = $1',
    [uuid(ID_PREFIXES.paymentSession, sessionId)],
  );
  return rows[0]?.ref ?? '';
}

async function ordersOf(cart: CartBody) {
  const { rows } = await system.query<{ id: string; number: number; status: string }>(
    `SELECT id, number::int, financial_status AS status FROM tenant.orders WHERE cart_id = $1`,
    [uuid(ID_PREFIXES.cart, cart.id)],
  );
  return rows;
}

async function levelOf(variantId: string) {
  const { rows } = await system.query(
    `SELECT on_hand, committed, reserved FROM tenant.inventory_levels WHERE variant_id = $1`,
    [uuid(ID_PREFIXES.variant, variantId)],
  );
  return rows[0] as Body;
}

async function read(cart: CartBody): Promise<CartBody> {
  return (await shop('GET', `/carts/${cart.id}`, cart)).body as CartBody;
}

/** Ends the payment's time, as the clock would. */
async function expire(cart: CartBody, sessionId: string): Promise<void> {
  await system.query(
    `UPDATE tenant.payment_sessions SET expires_at = now() - interval '1 hour' WHERE id = $1`,
    [uuid(ID_PREFIXES.paymentSession, sessionId)],
  );
  await system.query(
    `UPDATE tenant.carts SET locked_until = now() - interval '1 hour' WHERE id = $1`,
    [uuid(ID_PREFIXES.cart, cart.id)],
  );
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('checkout');
  context = { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } };
  key = String((await admin('POST', '/publishable-keys', { name: 'Headless' })).key);
  const zone = await admin('POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  const rate = await admin('POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 490 },
  });
  shippingRate = uuid(ID_PREFIXES.shippingRate, String(rate.id));
  await admin('POST', '/taxes/rates', { countryCode: 'DE', name: 'MwSt', rate: '0.19' });
  const methods = harness.api.get(PaymentMethods, { strict: false });
  const created = await harness.api
    .get(UnitOfWork, { strict: false })
    .run(context, () =>
      methods.create(
        { storeId: store.storeUuid, currency: 'EUR' },
        { provider: 'fake', mode: 'test', displayName: 'Card', enabled: true, credentials: FAKE },
      ),
    );
  if (!created.ok) throw new Error(created.error.message);
  card = encodeTypeId(ID_PREFIXES.paymentProvider, created.value.id);
  cash = String(
    (
      await admin('POST', '/payments/providers', {
        provider: 'cash_on_delivery',
        displayName: 'Cash on delivery',
        instructions: 'Have the amount ready.',
        enabled: true,
      })
    ).id,
  );
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());
afterEach(() => {
  fakeBank.online = true;
});

describe('a guest pays by card (CHK-001, CHK-007)', () => {
  it('gives contact and address, chooses shipping, pays, and gets the order', async () => {
    const variantId = await variant(2_000, 5);
    const cart = await readyCart(variantId, 2);
    // 40.00 of goods, 4.90 of shipping, 19% on the goods.
    expect(cart.totals).toMatchObject({
      subtotal: { amount: 4_000 },
      shippingTotal: { amount: 490 },
      taxTotal: { amount: 760 },
      total: { amount: 5_250, currency: 'EUR' },
    });
    const rates = await shop('GET', `/carts/${cart.id}/shipping-rates`, cart);
    expect(rates.body).toMatchObject({
      status: 'available',
      rates: [{ code: shippingRate, name: 'Standard', selected: true }],
    });
    const methods = await shop('GET', `/carts/${cart.id}/payment-methods`, cart);
    expect(methods.body).toEqual({
      required: true,
      data: [
        { id: card, name: 'Card', flow: 'redirect', instructions: '', test: true },
        {
          id: cash,
          name: 'Cash on delivery',
          flow: 'manual',
          instructions: 'Have the amount ready.',
          test: false,
        },
      ],
    });

    const session = await pay(cart, { expectedTotal: cart.totals.total });
    expect(session.status, session.text).toBe(201);
    expect(session.body).toMatchObject({ status: 'requires_action', amount: { amount: 5_250 } });
    expect(await levelOf(variantId)).toEqual({ on_hand: 5, committed: 0, reserved: 2 });
    expect((await read(cart)).status).toBe('locked');
    // The shopper sees their own units as available.
    expect((await read(cart)).checkoutReady).toBe(true);

    const waiting = await complete(cart, { paymentSessionId: session.body.id });
    expect(waiting.body).toEqual({ status: 'pending', order: null });

    fakeBank.pay(await refOf(String(session.body.id)));
    const done = await complete(cart, { paymentSessionId: session.body.id });
    expect(done.status, done.text).toBe(200);
    const order = done.body.order as { name: string; statusToken: string };
    expect(order.name).toBe('#1001');
    expect(await levelOf(variantId)).toEqual({ on_hand: 5, committed: 2, reserved: 0 });

    const page = await shop('GET', `/orders/${order.statusToken}`, null);
    expect(page.status, page.text).toBe(200);
    expect(page.body).toMatchObject({
      name: '#1001',
      financialStatus: 'paid',
      fulfillmentStatus: 'unfulfilled',
      test: true,
      email: 'ada@example.test',
      lines: [{ quantity: 2, unitPrice: { amount: 2_000 }, total: { amount: 4_760 } }],
      shipping: { title: 'Standard', amount: { amount: 490 } },
      taxes: [{ title: 'MwSt', rate: '19', amount: { amount: 760 } }],
      totals: { total: { amount: 5_250 } },
      shippingAddress: { city: 'Berlin' },
      payment: { name: 'Card' },
    });
    // The same answer again, and a cart that no longer changes.
    expect((await complete(cart, { paymentSessionId: session.body.id })).body).toEqual(done.body);
    expect((await shop('PATCH', `/carts/${cart.id}`, cart, { note: 'Hi' })).status).toBe(409);
    expect((await pay(cart)).status).toBe(409);
  });

  it('writes the customer, the ledger’s order, the timeline and the events with it', async () => {
    const cart = await readyCart(await variant(1_000), 1, 'grace@example.test');
    await shop('PATCH', `/carts/${cart.id}`, cart, { marketingOptIn: true, note: 'Ring twice' });
    const session = await started(cart);
    fakeBank.pay(session.ref);
    expect((await complete(cart, { paymentSessionId: session.id })).status).toBe(200);

    const [order] = await ordersOf(cart);
    const { rows: written } = await system.query(
      `SELECT c.email, c.state, c.marketing_consent_source AS source, o.note,
              (SELECT count(*)::int FROM tenant.transactions t WHERE t.order_id = o.id) AS paid,
              (SELECT array_agg(e.type ORDER BY e.id) FROM tenant.order_events e
                WHERE e.order_id = o.id) AS timeline,
              (SELECT array_agg(x.type ORDER BY x.id) FROM platform.outbox_events x
                WHERE x.aggregate_id = o.id) AS events
         FROM tenant.orders o JOIN tenant.customers c ON c.id = o.customer_id WHERE o.id = $1`,
      [order?.id],
    );
    expect(written).toEqual([
      {
        email: 'grace@example.test',
        state: 'guest',
        source: 'checkout',
        note: 'Ring twice',
        paid: 2,
        timeline: ['placed', 'paid'],
        events: ['order.placed', 'order.paid'],
      },
    ]);
    const { rows: begun } = await system.query(
      `SELECT count(*)::int AS count FROM platform.outbox_events
        WHERE type = 'checkout.started' AND aggregate_id = $1`,
      [uuid(ID_PREFIXES.cart, cart.id)],
    );
    expect(begun).toEqual([{ count: 1 }]);
  });
});

describe('one cart, one order (commerce flows §4.1)', () => {
  it('whoever completes it, however often, at the same moment', async () => {
    const variantId = await variant(1_500, 10);
    const cart = await readyCart(variantId);
    const session = await started(cart);
    fakeBank.pay(session.ref);
    const notice = fakeBank.notification(FAKE, session.ref);
    const notify = () =>
      apiFetch(`${harness.url}/webhooks/payments/fake/${store.storeId}/${card}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...notice.headers },
        body: notice.body,
      });

    const [first, second, third] = await Promise.all([
      complete(cart, { paymentSessionId: session.id }),
      complete(cart, { paymentSessionId: session.id }),
      complete(cart, { paymentSessionId: session.id }),
      notify(),
      notify(),
      harness.api
        .get(CompleteCheckout, { strict: false })
        .settle(context, uuid(ID_PREFIXES.paymentSession, session.id)),
    ]);

    for (const reply of [first, second, third]) expect(reply.status, reply.text).toBe(200);
    await vi.waitFor(async () => {
      expect((await complete(cart, { paymentSessionId: session.id })).body.status).toBe(
        'completed',
      );
    }, 20_000);
    expect(await ordersOf(cart)).toHaveLength(1);
    expect(await levelOf(variantId)).toMatchObject({ committed: 1, reserved: 0 });
    const { rows } = await system.query(
      `SELECT count(*)::int AS count FROM platform.outbox_events e
         JOIN tenant.orders o ON o.id = e.aggregate_id
        WHERE o.cart_id = $1 AND e.type = 'order.placed'`,
      [uuid(ID_PREFIXES.cart, cart.id)],
    );
    expect(rows).toEqual([{ count: 1 }]);
  });

  it('also when the shopper never comes back: the notification is enough', async () => {
    const cart = await readyCart(await variant(1_500));
    const session = await started(cart);
    fakeBank.pay(session.ref);
    const { body, headers } = fakeBank.notification(FAKE, session.ref);
    await apiFetch(`${harness.url}/webhooks/payments/fake/${store.storeId}/${card}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

    await vi.waitFor(async () => {
      expect(await ordersOf(cart)).toMatchObject([{ status: 'paid' }]);
    }, 25_000);
  });

  it('numbers the orders of a store one after another', async () => {
    const variantId = await variant(900);
    const carts = await Promise.all([1, 2, 3, 4].map(() => readyCart(variantId)));
    const replies = await Promise.all(
      carts.map((cart) => complete(cart, { paymentMethodId: cash })),
    );
    for (const reply of replies) expect(reply.status, reply.text).toBe(200);
    const numbers = (await Promise.all(carts.map(ordersOf))).flat().map(({ number }) => number);
    const lowest = Math.min(...numbers);
    expect(numbers.toSorted((a, b) => a - b)).toEqual([0, 1, 2, 3].map((n) => lowest + n));
  });
});

describe('orders without a payment session (CHK-006)', () => {
  it('cash on delivery waits for its payment', async () => {
    const variantId = await variant(1_000, 1);
    const cart = await readyCart(variantId);
    expect((await complete(cart, { paymentMethodId: card })).status).toBe(422);

    const done = await complete(cart, {
      paymentMethodId: cash,
      expectedTotal: cart.totals.total,
    });

    expect(done.status, done.text).toBe(200);
    const { statusToken } = done.body.order as { statusToken: string };
    expect((await shop('GET', `/orders/${statusToken}`, null)).body).toMatchObject({
      financialStatus: 'pending',
      payment: { name: 'Cash on delivery', instructions: 'Have the amount ready.' },
    });
    expect(await levelOf(variantId)).toMatchObject({ committed: 1, reserved: 0 });
    expect((await complete(cart, { paymentMethodId: cash })).body).toEqual(done.body);
  });

  it('a cart that costs nothing needs no payment and no address', async () => {
    const free = await variant(0, undefined, { requiresShipping: false });
    const created = await shop('POST', '/carts', null, {
      lines: [{ variantId: free, quantity: 1 }],
    });
    const cart = created.body as CartBody;
    await shop('PATCH', `/carts/${cart.id}`, cart, { email: 'free@example.test' });
    expect((await shop('GET', `/carts/${cart.id}/payment-methods`, cart)).body).toEqual({
      required: false,
      data: [],
    });
    expect((await pay(cart)).status).toBe(422);

    const done = await complete(cart, {});

    expect(done.status, done.text).toBe(200);
    const { statusToken } = done.body.order as { statusToken: string };
    expect((await shop('GET', `/orders/${statusToken}`, null)).body).toMatchObject({
      financialStatus: 'paid',
      fulfillmentStatus: 'not_required',
      payment: null,
      shippingAddress: null,
    });
  });
});

describe('what goes wrong (P4.7.8; commerce flows §12)', () => {
  it('a declined payment leaves the cart open, its stock free, and may be tried again', async () => {
    const variantId = await variant(1_000, 1);
    const cart = await readyCart(variantId);
    const session = await started(cart);
    fakeBank.pay(session.ref, 'declined');

    const refused = await complete(cart, { paymentSessionId: session.id });

    expect(refused.status).toBe(402);
    expect(refused.body).toMatchObject({
      code: 'payment_failed',
      meta: { providerCode: 'card_declined' },
    });
    expect((await read(cart)).status).toBe('active');
    expect(await levelOf(variantId)).toMatchObject({ committed: 0, reserved: 0 });
    const again = await started(cart);
    expect(again.id).not.toBe(session.id);
    fakeBank.pay(again.ref);
    expect((await complete(cart, { paymentSessionId: again.id })).status).toBe(200);
    expect(await ordersOf(cart)).toHaveLength(1);
  });

  it('two shoppers cannot buy the last unit', async () => {
    const variantId = await variant(1_000, 1);
    const carts = await Promise.all([readyCart(variantId), readyCart(variantId)]);

    const replies = await Promise.all(carts.map((cart) => pay(cart)));

    expect(replies.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    expect(replies.find(({ status }) => status === 409)?.body.code).toBe('insufficient_stock');
    expect(await levelOf(variantId)).toMatchObject({ reserved: 1 });
  });

  it('a changed cart gives its payment up', async () => {
    const variantId = await variant(1_000, 3);
    const cart = await readyCart(variantId);
    const session = await started(cart);

    const changed = await shop('POST', `/carts/${cart.id}/lines`, cart, { variantId, quantity: 1 });

    expect(changed.status, changed.text).toBe(200);
    expect(changed.body).toMatchObject({ status: 'active', itemCount: 2 });
    expect(fakeBank.payments.get(session.ref)?.status).toBe('canceled');
    expect(await levelOf(variantId)).toMatchObject({ reserved: 0 });
    expect((await complete(cart, { paymentSessionId: session.id })).status).toBe(402);
  });

  it('a cart changed after the shopper paid, before the platform heard of it, gives the money back', async () => {
    const cart = await readyCart(await variant(1_000));
    const session = await started(cart);
    fakeBank.pay(session.ref);
    const changed = await shop('PATCH', `/carts/${cart.id}`, cart, { note: 'Wait' });
    expect(changed.status).toBe(200);
    expect(fakeBank.payments.get(session.ref)?.status).toBe('canceled');
  });

  it('the same method answers the same payment; another one replaces it', async () => {
    const cart = await readyCart(await variant(1_000));

    const twice = await Promise.all([pay(cart), pay(cart)]);

    for (const reply of twice) expect(reply.status, reply.text).toBe(201);
    expect(twice[0].body.id).toBe(twice[1].body.id);
    const done = await complete(cart, { paymentMethodId: cash });
    expect(done.status, done.text).toBe(200);
    expect(fakeBank.payments.get(await refOf(String(twice[0].body.id)))?.status).toBe('canceled');
  });

  it('a payment whose time is over gives everything back', async () => {
    const variantId = await variant(1_000, 1);
    const cart = await readyCart(variantId);
    const session = await started(cart);
    await expire(cart, session.id);
    const overdue = await harness.api
      .get(UnitOfWork, { strict: false })
      .run(context, () =>
        harness.api.get(CartLocks, { strict: false }).overdue(systemClock.now(), 1_000),
      );
    expect(overdue.map(({ cartId }) => cartId)).toContain(uuid(ID_PREFIXES.cart, cart.id));

    const settled = await harness.api
      .get(CompleteCheckout, { strict: false })
      .settle(context, uuid(ID_PREFIXES.paymentSession, session.id));

    expect(settled).toEqual({ ok: true, value: { kind: 'failed', reason: 'expired' } });
    expect((await read(cart)).status).toBe('active');
    expect(await levelOf(variantId)).toMatchObject({ reserved: 0 });
    expect(fakeBank.payments.get(session.ref)?.status).toBe('canceled');
  });

  it('money for a cart that no longer waits for it is given back', async () => {
    const cart = await readyCart(await variant(1_000));
    const session = await started(cart);
    fakeBank.pay(session.ref);
    // As if a deployment or an operator had opened the cart behind the payment's back.
    await system.query(
      `UPDATE tenant.carts SET status = 'active', locked_until = NULL, checkout_snapshot = NULL
        WHERE id = $1`,
      [uuid(ID_PREFIXES.cart, cart.id)],
    );

    expect((await complete(cart, { paymentSessionId: session.id })).body).toMatchObject({
      meta: { providerCode: 'order_impossible' },
    });
    expect(fakeBank.payments.get(session.ref)?.status).toBe('canceled');
    expect(await ordersOf(cart)).toEqual([]);
  });

  it('says what is missing, and what changed', async () => {
    const variantId = await variant(1_000, 5);
    const created = await shop('POST', '/carts', null, { lines: [{ variantId, quantity: 1 }] });
    const cart = created.body as CartBody;
    const missing = await pay(cart);
    expect(missing.status).toBe(422);
    expect((missing.body.errors as { path: string }[]).map(({ path }) => path)).toEqual([
      'email',
      'shippingAddress',
    ]);
    const wrong = await shop('PATCH', `/carts/${cart.id}`, cart, {
      shippingAddress: { ...ADDRESS, postalCode: '1' },
    });
    expect(wrong.body).toMatchObject({ errors: [{ path: 'shippingAddress.postalCode' }] });

    const ready = await readyCart(variantId);
    const stale = await pay(ready, { expectedTotal: { amount: 1, currency: 'EUR' } });
    expect(stale.status).toBe(409);
    expect(stale.body.meta).toMatchObject({ reason: 'total_changed' });
    const foreign = await pay(ready, { returnUrl: 'https://phishing.example/return' });
    expect(foreign.body).toMatchObject({ errors: [{ path: 'returnUrl' }] });
    expect(await levelOf(variantId)).toMatchObject({ reserved: 0 });
  });
});

describe('a discount code (DSC-004)', () => {
  it('is claimed by the payment, freed by its end, and kept by the order', async () => {
    const code = `LAST${randomUUID().slice(0, 6)}`.toUpperCase();
    const discount = await admin('POST', '/discounts', {
      code,
      kind: 'percentage',
      value: { kind: 'percentage', percentageBps: 1_000 },
      usageLimit: 1,
    });
    const used = async () =>
      Number((await admin('GET', `/discounts/${String(discount.id)}`)).usedCount);
    const variantId = await variant(1_000);
    const [first, second] = [await readyCart(variantId), await readyCart(variantId)];
    for (const cart of [first, second]) {
      const applied = await shop('POST', `/carts/${cart.id}/discount-codes`, cart, { code });
      expect(applied.status, applied.text).toBe(200);
    }
    const session = await started(first);
    expect(await used()).toBe(1);
    // The other cart pays without it, and is told so by the total it was shown.
    expect((await pay(second, { expectedTotal: { amount: 1_561, currency: 'EUR' } })).status).toBe(
      409,
    );
    fakeBank.pay(session.ref, 'declined');
    await complete(first, { paymentSessionId: session.id });
    expect(await used()).toBe(0);

    const done = await complete(second, { paymentMethodId: cash });
    expect(done.status, done.text).toBe(200);
    expect(await used()).toBe(1);
    const { statusToken } = done.body.order as { statusToken: string };
    expect((await shop('GET', `/orders/${statusToken}`, null)).body).toMatchObject({
      discounts: [{ code, amount: { amount: 100 } }],
    });
  });
});

describe('the settings (CHK-011)', () => {
  it('ask for a phone number, a company and the terms', async () => {
    const settings = await admin('GET', '/settings/checkout');
    const strict = await admin(
      'PATCH',
      '/settings/checkout',
      { phone: 'required', company: 'required', termsRequired: true },
      settings.version,
    );
    try {
      const cart = await readyCart(await variant(1_000));
      const refused = await complete(cart, { paymentMethodId: cash });
      expect((refused.body.errors as { path: string }[]).map(({ path }) => path)).toEqual([
        'phone',
        'shippingAddress.company',
        'termsAccepted',
      ]);
      await shop('PATCH', `/carts/${cart.id}`, cart, {
        phone: '+49 30 1234',
        shippingAddress: { ...ADDRESS, company: 'Analytical Engines' },
      });
      const done = await complete(cart, { paymentMethodId: cash, termsAccepted: true });
      expect(done.status, done.text).toBe(200);
    } finally {
      await admin(
        'PATCH',
        '/settings/checkout',
        { phone: 'optional', company: 'hidden', termsRequired: false },
        strict.version,
      );
    }
  });
});

describe('the order status page (P4.7.6)', () => {
  it('opens with the token of an order of this store alone', async () => {
    const cart = await readyCart(await variant(1_000));
    const done = await complete(cart, { paymentMethodId: cash });
    const { id, statusToken } = done.body.order as { id: string; statusToken: string };
    const [route] = STOREFRONT_ORDER_ROUTES;
    expect(route.path).toContain('{orderToken}');

    expect((await shop('GET', `/orders/${id}`, null)).status).toBe(404);
    expect((await shop('GET', `/orders/${'A'.repeat(43)}`, null)).status).toBe(404);
    const reply = await shop('GET', `/orders/${statusToken}`, null);
    expect(reply.headers.get('cache-control')).toContain('no-store');
    expect(reply.text).not.toContain(statusToken);

    const rival = await harness.merchantWithStore('checkout-rival');
    const rivalKey = await harness.call(
      'POST',
      `/admin/v1/stores/${rival.storeId}/publishable-keys`,
      { cookie: rival.cookie, body: { name: 'Headless' } },
    );
    const foreign = await harness.call('GET', `/storefront/v1/orders/${statusToken}`, {
      headers: { [PUBLISHABLE_KEY_HEADER]: String(rivalKey.body.key) },
    });
    expect(foreign.status).toBe(404);
  });
});

// Last, as the bank's method is not offered for a while after it.
describe('a provider that does not answer (commerce flows §12)', () => {
  it('leaves the cart open for another method', async () => {
    const variantId = await variant(1_000, 1);
    const cart = await readyCart(variantId);
    fakeBank.online = false;

    expect((await pay(cart)).body.code).toBe('provider_unavailable');
    expect((await read(cart)).status).toBe('active');
    expect(await levelOf(variantId)).toMatchObject({ reserved: 0 });
    for (let count = 0; count < 2; count += 1) await pay(cart);
    // Three calls without an answer: shoppers are not sent there for a while.
    const offered = await shop('GET', `/carts/${cart.id}/payment-methods`, cart);
    expect((offered.body.data as { id: string }[]).map(({ id }) => id)).toEqual([cash]);
    expect((await complete(cart, { paymentMethodId: cash })).status).toBe(200);
  });
});
