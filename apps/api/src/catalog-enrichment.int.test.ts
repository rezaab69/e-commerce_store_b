// Catalog enrichment end to end (P6-WP8 Verify): HTTP into the API and the worker, with PostgreSQL
// and Valkey in containers. A merchant's own fields reach shoppers when they may; whoever bought
// something reviews it, once, and staff decide what others see; staff are told once what runs out;
// and a draft is published when its time comes.
import { randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { PublishProductsProcessor } from './modules/catalog/index.ts';
import { LowStock } from './modules/inventory/index.ts';
import { RequestReviewsProcessor } from './modules/reviews/index.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';
import type { JobContext } from './runtime/queue/worker-host.ts';

const { database } = inject('testServices');
const EVENTUALLY = { timeout: 20_000, interval: 200 };
const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};
const NO_RULES = { min: null, max: null, choices: [] };

const JOB: JobContext = {
  jobId: 'test',
  attempt: 1,
  deferrals: 0,
  retryLater: () => Promise.reject(new Error('nothing here is put off')),
};

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let store: Merchant;
let key: string;
let cash: string;

function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers: { 'idempotency-key': randomUUID(), ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

async function admin(...request: Parameters<typeof call>): Promise<Body> {
  const reply = await call(...request);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function ask(method: string, path: string, body?: unknown, token?: string) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(token === undefined ? {} : { [CART_TOKEN_HEADER]: token }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function shop(...request: Parameters<typeof ask>): Promise<Body> {
  const reply = await ask(...request);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function uuid(prefix: IdPrefix, id: unknown): Uuid {
  const decoded = decodeTypeId(prefix, String(id));
  if (!decoded.ok) throw new Error(String(id));
  return decoded.value;
}

interface Product {
  readonly id: string;
  readonly handle: string;
  readonly variantId: string;
}

async function product(changes: Body = {}, onHand = 10): Promise<Product> {
  const created = await admin('POST', '/products', {
    title: `Lamp ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount: 1_000 }, inventoryTracked: true, lowStockThreshold: 3 }],
    ...changes,
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  await admin('POST', '/inventory/adjustments', {
    reason: 'received',
    changes: [{ variantId, onHand }],
  });
  return { id: String(created.id), handle: String(created.handle), variantId };
}

/** An order of one unit, sent to its shopper; its page's token and its identifier. */
async function delivered({ variantId }: Product, email = `${randomUUID()}@example.test`) {
  const cart = await shop('POST', '/carts', { lines: [{ variantId, quantity: 1 }] });
  const [path, token] = [`/carts/${String(cart.id)}`, String(cart.token)];
  await shop('PATCH', path, { email, shippingAddress: ADDRESS, marketingOptIn: true }, token);
  const { rates } = await shop('GET', `${path}/shipping-rates`, undefined, token);
  await shop(
    'PUT',
    `${path}/shipping-rate`,
    { code: (rates as { code: string }[])[0]?.code },
    token,
  );
  const done = await shop('POST', `${path}/complete`, { paymentMethodId: cash }, token);
  const { statusToken } = done.order as { statusToken: string };
  const { data } = await admin('GET', `/orders?q=${encodeURIComponent(email)}`);
  const id = String((data as { id: string }[])[0]?.id);
  const order = await admin('GET', `/orders/${id}`);
  const send = () =>
    admin('POST', `/orders/${id}/fulfillments`, {
      lines: (order.lines as { id: string }[]).map((line) => ({ lineId: line.id, quantity: 1 })),
    });
  return { id, statusToken, email, send };
}

const inWorker = <T>(fn: () => Promise<T>): Promise<T> =>
  harness.worker
    .get(UnitOfWork, { strict: false })
    .run({ storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } }, fn);

async function emailsOf(type: string) {
  const { rows } = await system.query<{ to_email: string; status: string; subject: string }>(
    `SELECT to_email::text, status, subject FROM tenant.email_messages
     WHERE store_id = $1 AND type = $2`,
    [store.storeUuid, type],
  );
  return rows;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('enrichment');
  key = String((await admin('POST', '/publishable-keys', { name: 'Headless' })).key);
  const zone = await admin('POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await admin('POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 0 },
  });
  const method = await admin('POST', '/payments/providers', {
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

describe('custom data (CAT-010; P6.8.1)', () => {
  const define = (changes: Body) =>
    admin('POST', '/metafield-definitions', {
      ownerType: 'product',
      key: 'care',
      type: 'text',
      name: 'Care',
      description: '',
      rules: NO_RULES,
      isVisible: true,
      ...changes,
    });

  it('is held to its type, and reaches shoppers only when it may', async () => {
    const care = await define({});
    await define({ key: 'watts', type: 'number', name: 'Watts', isVisible: false });
    await define({ key: 'story', type: 'rich_text', name: 'Story' });
    await define({ ownerType: 'variant', key: 'origin', name: 'Origin' });
    await define({ ownerType: 'collection', key: 'season', type: 'date', name: 'Season' });
    const lamp = await product();
    const path = `/products/${lamp.id}/metafields`;

    const refused = await call('PUT', path, { values: { watts: 'nine', care: 'Dust', no: 1 } });
    expect(refused.status).toBe(422);
    expect(refused.body.errors).toMatchObject([
      { path: 'values.watts', code: 'invalid_type' },
      { path: 'values.no', code: 'unknown_key' },
    ]);
    const story = '<p onclick="alert(1)">Made by hand</p><script>alert(1)</script>';
    const saved = await admin('PUT', path, { values: { watts: 9, care: ' Dust it ', story } });
    expect(saved.data).toMatchObject([
      { definition: { key: 'care' }, value: 'Dust it' },
      { definition: { key: 'story' }, value: '<p>Made by hand</p>' },
      { definition: { key: 'watts' }, value: 9 },
    ]);
    await admin('PUT', `/variants/${lamp.variantId}/metafields`, { values: { origin: 'Oslo' } });

    const shown = await shop('GET', `/products/${lamp.handle}`);
    expect(shown.metafields).toMatchObject([
      { key: 'care', name: 'Care', type: 'text', value: 'Dust it' },
      { key: 'story' },
    ]);
    expect(shown.variants).toMatchObject([{ metafields: [{ key: 'origin', value: 'Oslo' }] }]);

    // Hidden, it is gone from the storefront and still there for staff.
    await admin(
      'PATCH',
      `/metafield-definitions/${String(care.id)}`,
      { isVisible: false },
      { 'if-match': etagOf(1) },
    );
    expect((await shop('GET', `/products/${lamp.handle}`)).metafields).toMatchObject([
      { key: 'story' },
    ]);
    await admin('DELETE', `/metafield-definitions/${String(care.id)}`);
    expect((await admin('GET', path)).data).toHaveLength(2);
  });

  it('of a customer or an order is for staff alone', async () => {
    const refused = await call('POST', '/metafield-definitions', {
      ownerType: 'customer',
      key: 'size',
      type: 'text',
      name: 'Size',
      description: '',
      rules: NO_RULES,
      isVisible: true,
    });
    expect(refused.status).toBe(422);
    await define({ ownerType: 'customer', key: 'size', name: 'Size', isVisible: false });
    await define({
      ownerType: 'order',
      key: 'gift',
      type: 'boolean',
      name: 'Gift',
      isVisible: false,
    });
    const order = await delivered(await product());
    await admin('PUT', `/orders/${order.id}/metafields`, { values: { gift: true } });
    expect((await admin('GET', `/orders/${order.id}/metafields`)).data).toMatchObject([
      { value: true },
    ]);
    const { customerId } = await admin('GET', `/orders/${order.id}`);
    const id = String(customerId);
    await admin('PUT', `/customers/${id}/metafields`, { values: { size: 'M' } });
    expect((await admin('GET', `/customers/${id}/metafields`)).data).toMatchObject([
      { value: 'M' },
    ]);
    const page = await ask('GET', `/orders/${order.statusToken}`);
    expect(page.text).not.toContain('gift');
  });
});

describe('reviews (CAT-011; P6.8.2)', () => {
  const TEXT = { rating: 4, title: 'Bright', body: 'A lovely lamp.', authorName: 'Ada' };

  it('are of a purchase that arrived, one each, and shown when staff agree', async () => {
    const lamp = await product();
    const order = await delivered(lamp);
    const path = `/orders/${order.statusToken}/reviews`;
    expect(await shop('GET', path)).toEqual({ data: [] });
    expect((await ask('PUT', `${path}/${lamp.id}`, TEXT)).status).toBe(404);
    await order.send();
    expect(await shop('GET', path)).toMatchObject({ data: [{ productId: lamp.id, review: null }] });

    // Twice at the same moment is one review.
    const both = await Promise.all([
      ask('PUT', `${path}/${lamp.id}`, TEXT),
      ask('PUT', `${path}/${lamp.id}`, TEXT),
    ]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect(await shop('GET', `/products/${lamp.handle}/reviews`)).toMatchObject({
      data: [],
      rating: null,
    });
    const { data } = await admin('GET', `/reviews?status=pending&productId=${lamp.id}`);
    expect(data).toMatchObject([{ rating: 4, order: { id: order.id }, product: { id: lamp.id } }]);
    const [{ id = '' } = {}] = data as { id?: string }[];

    await admin('PATCH', `/reviews/${id}`, { status: 'published' });
    const other = await delivered(lamp);
    await other.send();
    await shop('PUT', `/orders/${other.statusToken}/reviews/${lamp.id}`, { ...TEXT, rating: 5 });
    const second = await admin('GET', `/reviews?status=pending&productId=${lamp.id}`);
    const [{ id: secondId = '' } = {}] = second.data as { id?: string }[];
    await admin('PATCH', `/reviews/${secondId}`, { status: 'published' });
    const shown = await shop('GET', `/products/${lamp.handle}/reviews?limit=1`);
    expect(shown).toMatchObject({
      data: [{ rating: 5, authorName: 'Ada' }],
      page: { hasMore: true },
      rating: { average: 4.5, count: 2 },
    });
    const { nextCursor } = shown.page as { nextCursor: string };
    expect(
      await shop('GET', `/products/${lamp.handle}/reviews?limit=1&cursor=${nextCursor}`),
    ).toMatchObject({ data: [{ rating: 4 }], page: { hasMore: false } });
    expect((await shop('GET', `/products/${lamp.handle}`)).rating).toEqual({
      average: 4.5,
      count: 2,
    });
    // Nothing of the order or its shopper is public.
    expect(JSON.stringify(shown)).not.toMatch(/ord_|example\.test/);

    await admin('DELETE', `/reviews/${secondId}`);
    await admin('PATCH', `/reviews/${id}`, { status: 'rejected' });
    expect((await shop('GET', `/products/${lamp.handle}`)).rating).toBeNull();
  });

  it('that look like spam wait, and a flood from one address stops', async () => {
    const settings = await admin('GET', '/settings/reviews');
    await admin(
      'PATCH',
      '/settings/reviews',
      { moderation: 'suspicious' },
      { 'if-match': etagOf(Number(settings.version)) },
    );
    const lamp = await product();
    const order = await delivered(lamp);
    await order.send();
    const path = `/orders/${order.statusToken}/reviews/${lamp.id}`;
    expect(await shop('PUT', path, TEXT)).toMatchObject({ review: { status: 'published' } });
    const spam = { ...TEXT, body: 'Cheaper at https://spam.example' };
    expect(await shop('PUT', path, spam)).toMatchObject({ review: { status: 'pending' } });
    expect((await admin('GET', '/reviews?q=cheaper')).data).toMatchObject([
      { suspicions: ['link'] },
    ]);
    const statuses: number[] = [];
    for (let n = 0; n < 8; n += 1) statuses.push((await ask('PUT', path, TEXT)).status);
    expect(statuses).toContain(429);
  });

  it('are asked for once, of those who agreed, days after the order was sent', async () => {
    const settings = await admin('GET', '/settings/reviews');
    await admin(
      'PATCH',
      '/settings/reviews',
      { requestEmails: true, requestAfterDays: 7 },
      { 'if-match': etagOf(Number(settings.version)) },
    );
    const lamp = await product();
    const [due, early] = [await delivered(lamp), await delivered(lamp)];
    await due.send();
    await early.send();
    await system.query(
      `UPDATE tenant.fulfillments SET shipped_at = shipped_at - interval '8 days'
       WHERE order_id = $1`,
      [uuid(ID_PREFIXES.order, due.id)],
    );
    const processor = harness.worker.get(RequestReviewsProcessor, { strict: false });
    const run = () => processor.process({ storeId: store.storeUuid, data: {} }, JOB);
    expect(await run()).toEqual({ requested: 1 });
    expect(await run()).toEqual({ requested: 0 });
    await vi.waitFor(async () => {
      expect(await emailsOf('review_request')).toMatchObject([
        { to_email: due.email, status: 'sent' },
      ]);
    }, EVENTUALLY);
  });
});

describe('what runs out (INV-005; P6.8.3)', () => {
  it('is told to the owner once, until there is more', async () => {
    const digest = () => inWorker(() => harness.worker.get(LowStock, { strict: false }).digest());
    await digest();
    const scarce = await product({ title: 'Scarce lamp' }, 2);
    expect(await digest()).toBe(1);
    expect(await digest()).toBe(0);
    await vi.waitFor(async () => {
      expect((await emailsOf('staff_low_stock')).map(({ status }) => status)).toContain('sent');
    }, EVENTUALLY);
    const set = (onHand: number) =>
      admin('POST', '/inventory/adjustments', {
        reason: 'received',
        changes: [{ variantId: scarce.variantId, onHand }],
      });
    await set(20);
    expect(await digest()).toBe(0);
    await set(1);
    expect(await digest()).toBe(1);
  });
});

describe('scheduled publishing (CAT-012; P6.8.4)', () => {
  it('publishes a draft when its time comes', async () => {
    // eslint-disable-next-line no-restricted-syntax -- the database's clock is the machine's
    const publishAt = new Date(Date.now() + 60 * 60_000).toISOString();
    const lamp = await product({ status: 'draft', publishAt });
    expect(await admin('GET', `/products/${lamp.id}`)).toMatchObject({
      status: 'draft',
      publishAt,
    });
    const past = await call('POST', '/products', {
      title: 'Late',
      publishAt: '2020-01-01T00:00:00.000Z',
    });
    expect(past.body).toMatchObject({ errors: [{ path: 'publishAt', code: 'not_future' }] });

    const processor = harness.worker.get(PublishProductsProcessor, { strict: false });
    const run = () => processor.process({ storeId: store.storeUuid, data: {} }, JOB);
    expect(await run()).toEqual({ published: 0 });
    await system.query(`UPDATE tenant.products SET publish_at = now() WHERE id = $1`, [
      uuid(ID_PREFIXES.product, lamp.id),
    ]);
    expect(await run()).toEqual({ published: 1 });
    expect(await admin('GET', `/products/${lamp.id}`)).toMatchObject({
      status: 'active',
      publishAt: null,
    });
    expect((await ask('GET', `/products/${lamp.handle}`)).status).toBe(200);
  });
});
