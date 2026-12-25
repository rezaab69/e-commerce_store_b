// Order operations end to end (P6-WP7): HTTP into the API with PostgreSQL and Valkey in containers,
// a fake bank, and the worker. A draft order is paid by its link; a payment is held and then taken
// or given up; an order is collected in the store; its documents are made; orders are exported.
import { randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';
import type { StoreContext } from './runtime/tenant/store-context.ts';
import { HeldPayments } from './modules/orders/index.ts';
import { PaymentMethods } from './modules/payments/index.ts';
// The bank is of the test alone, and of no module's interface.
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';

const { database } = inject('testServices');
const FAKE = { apiKey: 'api-key', webhookSecret: 'webhook-secret' };
const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let store: Merchant;
let context: StoreContext;
let key: string;
let card: string;

async function admin(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Body> {
  const reply = await harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers,
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

const act = (path: string, body?: unknown) =>
  admin('POST', path, body, { 'idempotency-key': randomUUID() });

function shop(method: string, path: string, token: string | null, body?: unknown) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(token === null ? {} : { [CART_TOKEN_HEADER]: token }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function variant(amount: number, onHand: number): Promise<string> {
  const created = await admin('POST', '/products', {
    title: `Mug ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount }, inventoryTracked: true }],
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  await admin('POST', '/inventory/adjustments', {
    reason: 'received',
    changes: [{ variantId, onHand }],
  });
  return variantId;
}

function uuid(prefix: Parameters<typeof decodeTypeId>[0], id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

/** Pays the cart with the fake bank, which approves it, and answers the reply of its completion. */
async function pay(cartId: string, token: string) {
  const session = await shop('POST', `/carts/${cartId}/payment-sessions`, token, {
    paymentMethodId: card,
    returnUrl: `http://${store.handle}.stores.localhost:3000/checkout/return`,
  });
  expect(session.status, session.text).toBe(201);
  const { rows } = await system.query<{ ref: string }>(
    'SELECT provider_ref AS ref FROM tenant.payment_sessions WHERE id = $1',
    [uuid(ID_PREFIXES.paymentSession, String(session.body.id))],
  );
  const ref = rows[0]?.ref ?? '';
  fakeBank.pay(ref);
  const done = await shop('POST', `/carts/${cartId}/complete`, token, {
    paymentSessionId: session.body.id,
  });
  expect(done.status, done.text).toBe(200);
  return { ref, order: done.body.order as { name: string } };
}

async function orderNamed(name: string): Promise<Body & { readonly id: string }> {
  const { data } = await admin('GET', `/orders?q=${encodeURIComponent(name)}`);
  const id = String((data as { id: string }[])[0]?.id);
  return { ...(await admin('GET', `/orders/${id}`)), id };
}

async function paidCart(variantId: string) {
  const created = await shop('POST', '/carts', null, { lines: [{ variantId, quantity: 1 }] });
  const { id, token } = created.body as { id: string; token: string };
  const contact = await shop('PATCH', `/carts/${id}`, token, {
    email: `ada-${randomUUID().slice(0, 8)}@example.test`,
    shippingAddress: ADDRESS,
  });
  expect(contact.status, contact.text).toBe(200);
  return { id, token };
}

async function chooseRate(cartId: string, token: string, method: string): Promise<void> {
  const offered = await shop('GET', `/carts/${cartId}/shipping-rates`, token);
  const rate = (offered.body.rates as { code: string; method: string }[]).find(
    (each) => each.method === method,
  );
  const chosen = await shop('PUT', `/carts/${cartId}/shipping-rate`, token, { code: rate?.code });
  expect(chosen.status, chosen.text).toBe(200);
}

async function emailsOf(type: string): Promise<readonly { to_email: string; status: string }[]> {
  const { rows } = await system.query<{ to_email: string; status: string }>(
    `SELECT to_email::text, status FROM tenant.email_messages WHERE store_id = $1 AND type = $2`,
    [store.storeUuid, type],
  );
  return rows;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('operations');
  context = { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } };
  key = String((await admin('POST', '/publishable-keys', { name: 'Headless' })).key);
  const zone = await admin('POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await admin('POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 490 },
  });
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
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('a draft order (ORD-008; P6.7.3)', () => {
  it('is made by staff, sent, opened by its link, paid, and becomes an order', async () => {
    const variantId = await variant(2_000, 3);
    const draft = await admin('POST', '/draft-orders', {
      email: 'phone@example.test',
      lines: [
        { variantId, quantity: 2, price: { amount: 1_500 } },
        { title: 'Engraving', quantity: 1, price: { amount: 700 }, requiresShipping: false },
      ],
      shipping: { name: 'By courier', price: { amount: 300 } },
    });
    expect(draft).toMatchObject({
      status: 'open',
      itemCount: 3,
      total: { amount: 4_000, currency: 'EUR' },
      lines: [{ hasOwnPrice: true, price: { amount: 1_500 } }, { variantId: null }],
    });

    const sent = await act(`/draft-orders/${String(draft.id)}/send`, { message: 'As agreed' });
    expect(sent.status).toBe('sent');
    await vi.waitFor(async () => {
      expect(await emailsOf('order_invoice')).toMatchObject([
        { to_email: 'phone@example.test', status: 'sent' },
      ]);
    }, 20_000);

    // As the storefront opens it: the cart and its token are in the link.
    const [, cartId = '', token = ''] =
      /\/cart\/restore\/([^/]+)\/([^/]+)$/.exec(String(sent.paymentUrl)) ?? [];
    const opened = await shop('GET', `/carts/${cartId}`, token);
    expect(opened.body).toMatchObject({ isPrepared: true, totals: { total: { amount: 4_000 } } });
    const changed = await shop('POST', `/carts/${cartId}/lines`, token, { variantId, quantity: 1 });
    expect([changed.status, changed.body.code]).toEqual([409, 'conflict']);
    await shop('PATCH', `/carts/${cartId}`, token, { shippingAddress: ADDRESS });

    const { order } = await pay(cartId, token);
    const placed = await orderNamed(order.name);
    expect(placed).toMatchObject({
      financialStatus: 'paid',
      email: 'phone@example.test',
      lines: [{ isCustom: false }, { isCustom: true, title: 'Engraving' }],
      totals: { total: { amount: 4_000 } },
    });
    const { rows } = await system.query(
      'SELECT committed FROM tenant.inventory_levels WHERE variant_id = $1',
      [uuid(ID_PREFIXES.variant, variantId)],
    );
    expect(rows).toEqual([{ committed: 2 }]);
    expect(await admin('GET', `/draft-orders/${String(draft.id)}`)).toMatchObject({
      status: 'completed',
      paymentUrl: null,
      order: { name: order.name },
    });
    expect((await admin('GET', '/draft-orders?status=completed&q=phone')).data).toHaveLength(1);
    expect((await admin('GET', '/draft-orders?status=open')).data).toEqual([]);
  });

  it('is completed by staff for what is paid elsewhere', async () => {
    const draft = await admin('POST', '/draft-orders', {
      email: 'counter@example.test',
      lines: [{ title: 'Repair', quantity: 1, price: { amount: 5_000 }, requiresShipping: false }],
    });
    const done = await act(`/draft-orders/${String(draft.id)}/complete`, {
      paid: true,
      paymentName: 'Cash',
    });
    expect(done.status).toBe('completed');
    expect(await orderNamed((done.order as { name: string }).name)).toMatchObject({
      financialStatus: 'paid',
      payment: { provider: 'manual', name: 'Cash' },
      transactions: [{ kind: 'sale', amount: { amount: 5_000 } }],
    });
  });

  it('goes with its link when it is deleted', async () => {
    const draft = await admin('POST', '/draft-orders', {
      lines: [{ title: 'Repair', quantity: 1, price: { amount: 5_000 } }],
    });
    const [, cartId = '', token = ''] =
      /\/cart\/restore\/([^/]+)\/([^/]+)$/.exec(String(draft.paymentUrl)) ?? [];
    await admin('DELETE', `/draft-orders/${String(draft.id)}`);
    expect((await shop('GET', `/carts/${cartId}`, token)).status).toBe(404);
  });
});

describe('a payment that is held (PAY-009; P6.7.5)', () => {
  beforeAll(async () => {
    const settings = await admin('GET', '/settings/checkout');
    await admin(
      'PATCH',
      '/settings/checkout',
      { captureMode: 'manual' },
      {
        'if-match': etagOf(Number(settings.version)),
      },
    );
  });

  async function heldOrder() {
    const { id, token } = await paidCart(await variant(2_000, 5));
    await chooseRate(id, token, 'shipping');
    const { order, ref } = await pay(id, token);
    return { ref, order: await orderNamed(order.name) };
  }

  it('is taken once staff ask for it', async () => {
    const { order, ref } = await heldOrder();
    expect(order).toMatchObject({ financialStatus: 'authorized', paymentAction: null });
    expect(order.actions).toEqual(expect.arrayContaining(['capture', 'void']));
    expect(order.actions).not.toContain('cancel');
    // eslint-disable-next-line no-restricted-syntax -- the API runs by the machine's clock
    expect(Date.parse(String(order.captureBefore))).toBeGreaterThan(Date.now());
    expect(fakeBank.payments.get(ref)?.status).toBe('authorized');

    expect(await act(`/orders/${order.id}/capture`)).toMatchObject({ paymentAction: 'capture' });
    await vi.waitFor(async () => {
      expect(await admin('GET', `/orders/${order.id}`)).toMatchObject({
        financialStatus: 'paid',
        paymentAction: null,
      });
    }, 20_000);
    expect(fakeBank.payments.get(ref)?.status).toBe('captured');
  });

  it('is given up, and the order can then be cancelled', async () => {
    const { order } = await heldOrder();
    await act(`/orders/${order.id}/void`);
    await vi.waitFor(async () => {
      expect(await admin('GET', `/orders/${order.id}`)).toMatchObject({
        financialStatus: 'voided',
      });
    }, 20_000);
    expect(
      await act(`/orders/${order.id}/cancel`, { reason: 'other', restock: true }),
    ).toMatchObject({ status: 'cancelled' });
  });

  it('reminds staff before the bank gives it back, and says when it did', async () => {
    const { order, ref } = await heldOrder();
    const held = harness.worker.get(HeldPayments, { strict: false });
    await system.query(
      `UPDATE tenant.transactions SET processed_at = now() - interval '6 days'
        WHERE store_id = $1 AND order_id = $2`,
      [store.storeUuid, uuid(ID_PREFIXES.order, order.id)],
    );
    expect(await held.review(context)).toEqual({ reminded: 1, failures: [] });
    await vi.waitFor(async () => {
      expect(await emailsOf('staff_capture_reminder')).toMatchObject([{ status: 'sent' }]);
    }, 20_000);

    fakeBank.letGo(ref);
    expect(await held.review(context)).toEqual({ reminded: 0, failures: [] });
    expect(await admin('GET', `/orders/${order.id}`)).toMatchObject({ financialStatus: 'voided' });
  });
});

describe('an order that is collected (FUL-004; P6.7.4)', () => {
  it('is offered beside the rates, and its shopper is told when it is ready', async () => {
    await admin('POST', '/shipping/delivery-options', {
      kind: 'pickup',
      name: 'Collect in store',
      price: { amount: 0 },
      instructions: 'Marktplatz 1\nEvery day, 9 to 18',
    });
    await admin('POST', '/shipping/delivery-options', {
      kind: 'local_delivery',
      name: 'Elsewhere',
      price: { amount: 0 },
      countryCode: 'DE',
      cities: ['Hamburg'],
    });
    const { id, token } = await paidCart(await variant(2_000, 5));
    const offered = await shop('GET', `/carts/${id}/shipping-rates`, token);
    expect((offered.body.rates as { name: string }[]).map(({ name }) => name)).toEqual([
      'Collect in store',
      'Standard',
    ]);
    await chooseRate(id, token, 'pickup');
    const { order } = await pay(id, token);
    const placed = await orderNamed(order.name);
    expect(placed).toMatchObject({
      shipping: { method: 'pickup', title: 'Collect in store', amount: { amount: 0 } },
    });
    const [line] = placed.lines as { id: string }[];
    await act(`/orders/${placed.id}/fulfillments`, { lines: [{ lineId: line?.id, quantity: 1 }] });
    await vi.waitFor(async () => {
      expect(await emailsOf('ready_for_pickup')).toMatchObject([{ status: 'sent' }]);
    }, 20_000);
    expect(await emailsOf('shipping_confirmation')).toEqual([]);
  });
});

describe('the documents of an order, and the export of all (ORD-006, ORD-007)', () => {
  async function anOrder(): Promise<string> {
    const draft = await admin('POST', '/draft-orders', {
      email: 'papers@example.test',
      lines: [{ title: 'Repair', quantity: 1, price: { amount: 5_000 }, requiresShipping: false }],
    });
    const done = await act(`/draft-orders/${String(draft.id)}/complete`, {
      paid: false,
      paymentName: 'Bank transfer',
    });
    return (await orderNamed((done.order as { name: string }).name)).id;
  }

  it('numbers invoices one after another, and each order’s once', async () => {
    const settings = await admin('GET', '/settings/invoices');
    await admin(
      'PATCH',
      '/settings/invoices',
      { numbering: 'own', prefix: 'F-' },
      {
        'if-match': etagOf(Number(settings.version)),
      },
    );
    const [first, second] = [await anOrder(), await anOrder()];
    const make = (order: string) => admin('POST', `/orders/${order}/documents/invoice`);
    // Two who ask at once get the same.
    const both = await Promise.all([make(first), make(first)]);
    expect(both.map(({ filename }) => filename)).toEqual(['invoice-F-1.pdf', 'invoice-F-1.pdf']);
    const other = await make(second);
    expect(other).toMatchObject({ filename: 'invoice-F-2.pdf', contentType: 'application/pdf' });
    expect(Buffer.from(String(other.content), 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    const slip = await admin('POST', `/orders/${second}/documents/packing_slip`);
    expect(slip.filename).toMatch(/^packing-slip-/);
  });

  it('exports the orders of a filter, a row for each item', async () => {
    const created = await act('/bulk-jobs', {
      kind: 'order_export',
      filters: { q: 'phone@example.test' },
    });
    const { id } = created.job as { id: string };
    const url = await vi.waitFor(async () => {
      const { status, result } = await admin('GET', `/bulk-jobs/${id}`);
      expect(status).toBe('succeeded');
      return (result as { url: string }).url;
    }, 30_000);
    const text = await (await fetch(url)).text();
    const rows = text.trim().split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Order,Placed At,Email');
    expect(rows[2]).toContain('Engraving');
  });
});
