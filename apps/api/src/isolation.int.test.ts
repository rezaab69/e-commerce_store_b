// The tenant isolation suite (testing strategy §5.1; P1-WP3 Verify), over HTTP into the API with
// PostgreSQL and Valkey in containers. Two merchants, each with an organization and a store. For
// every route of a store, discovered from the contracts, the attacker tries the victim's store
// (isolation-cases.ts); the suite fails if a store route was not exercised. Then the database
// layer alone: a repository with its store filter removed still sees only its own store (P1.3.5),
// and a tenant job acts only on the store of its envelope.
import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  CART_TOKEN_HEADER,
  CUSTOMER_TOKEN_HEADER,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
  ROUTE_CONTRACTS,
  type RouteContract,
  storeScopeOf,
} from '@sb/contracts';
import {
  createUuidV7Generator,
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  type Uuid,
} from '@sb/core';
import { storeCounters } from '@sb/db';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';

import { liftStaffLimit, setApiAccess } from '../test/staff-limit.ts';
import { AppModule } from './app.module.ts';
import { loadApiEnv } from './env.ts';
import { KeyedMarketingTokens } from './modules/customers/infrastructure/marketing-tokens.ts';
import { TenantRepository } from './runtime/database/tenant-repository.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';
import { createHttpApp } from './runtime/http/http-app.ts';
import { createLogger } from './runtime/logging/logger.ts';
import type { JobQueue } from './runtime/queue/job.ts';
import { RandomSecretTokens } from './runtime/security/secret-tokens.ts';
import {
  defineTenantJob,
  enqueueTenantJob,
  TenantJobProcessor,
} from './runtime/queue/tenant-job.ts';
import { createJobDispatcher } from './runtime/queue/worker-host.ts';
import type { StoreContext } from './runtime/tenant/store-context.ts';
import {
  buildIsolationCases,
  type IsolationCase,
  namesStoreResource,
  type StoreIdentifiers,
} from './test-support/isolation-cases.ts';
import { apiFetch } from '../test/contract-check.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: { APP_ENV: 'test', DATABASE_URL: database.runtime, VALKEY_URL: valkeyUrl },
});
const logger = createLogger({
  service: 'api',
  level: 'silent',
  environment: env.APP_ENV,
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

interface Merchant {
  readonly cookie: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly storeId: string;
  readonly storeUuid: Uuid;
  /** The key its headless storefront sends. */
  readonly publishableKey: string;
  /** Strings that only this merchant's data contains: a response holding one leaks it. */
  readonly markers: readonly string[];
}

let api: NestFastifyApplication;
let url: string;
let system: Pool;
let valkey: Redis;
let units: UnitOfWork;
let victim: Merchant;
let attacker: Merchant;

/** Requests that `call` makes before the buckets are filled again: fewer than a session's burst. */
const CALLS_PER_FILL = 30;
let callsSinceFill = 0;

/**
 * Fills the rate limits' buckets. Every request comes from 127.0.0.1, and the fixture alone makes
 * more requests in one session than its burst holds (API design §8), which a fast runner spends
 * within a second. The limits have their own tests (platform-concerns.int.test.ts).
 */
async function fillBuckets(): Promise<void> {
  callsSinceFill = 0;
  const keys = [
    ...(await valkey.keys('ratelimit:auth:*')),
    ...(await valkey.keys('ratelimit:admin:*')),
    ...(await valkey.keys('ratelimit:storefront:*')),
    ...(await valkey.keys('ratelimit:customer-sign-in:*')),
  ];
  if (keys.length > 0) await valkey.del(...keys);
}

async function call(
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  callsSinceFill += 1;
  if (callsSinceFill > CALLS_PER_FILL) await fillBuckets();
  const response = await apiFetch(`${url}${path}`, {
    method,
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
}

/** Signs a merchant up and in, and creates a store; returns what identifies their data. */
async function merchantWithStore(label: string): Promise<Merchant> {
  const unique = randomUUID().slice(0, 8);
  const email = `${label}-${unique}@example.com`;
  const password = 'correct horse battery';
  await call('POST', '/auth/v1/signup', { body: { email, password, name: label } });
  const login = await apiFetch(`${url}/auth/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const me = await call('GET', '/admin/v1/me', { cookie });
  const userId = (me.body.user as { id: string }).id;
  const organizations = await call('GET', '/admin/v1/organizations', { cookie });
  const [organization] = organizations.body.data as { id: string }[];
  const organizationId = organization?.id ?? '';
  const handle = `${label}-${unique}`;
  const name = `${label} lamps ${unique}`;
  const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
    cookie,
    body: {
      name,
      handle,
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
    },
  });
  expect(created.status).toBe(201);
  const storeId = String(created.body.id);
  const decoded = decodeTypeId('store', storeId);
  if (!decoded.ok) throw new Error(`not a store id: ${storeId}`);
  const key = await call('POST', `/admin/v1/stores/${storeId}/publishable-keys`, {
    cookie,
    body: { name: 'Headless' },
  });
  expect(key.status, key.text).toBe(201);
  return {
    publishableKey: String(key.body.key),
    cookie,
    userId,
    organizationId,
    storeId,
    storeUuid: decoded.value,
    markers: [storeId, decoded.value, organizationId, handle, name, email, userId],
  };
}

beforeAll(async () => {
  api = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  url = (await api.getUrl()).replace('[::1]', '127.0.0.1');
  units = api.get(UnitOfWork);
  system = new Pool({ connectionString: database.system });
  valkey = new Redis(valkeyUrl);
  // Earlier test files signed up from the same address: start with fresh attempt counters.
  await fillBuckets();
  victim = await merchantWithStore('victim');
  attacker = await merchantWithStore('attacker');
  // Every route that changes staff gets members or invitations of its own.
  await liftStaffLimit(api, database.system, victim.storeUuid);
  await liftStaffLimit(api, database.system, attacker.storeUuid);
  await setApiAccess(api, database.system, victim.storeUuid);
  await setApiAccess(api, database.system, attacker.storeUuid);
});

afterAll(async () => {
  await api.close();
  await system.end();
  valkey.disconnect();
});

beforeEach(fillBuckets);

/** A session of the customer, written to the table: this suite runs no worker to email a code. */
async function sessionOf(merchant: Merchant, customerId: string): Promise<string> {
  const decoded = decodeTypeId('cus', customerId);
  if (!decoded.ok) throw new Error(`not a customer: ${customerId}`);
  const { token, hash } = new RandomSecretTokens().create();
  await system.query(`update tenant.customers set state = 'registered' where id = $1`, [
    decoded.value,
  ]);
  await system.query(
    `insert into tenant.customer_sessions
       (id, store_id, customer_id, token_hash, created_at, expires_at)
     values ($1, $2, $3, $4, now(), now() + interval '1 day')`,
    [randomUUID(), merchant.storeUuid, decoded.value, hash],
  );
  return token;
}

/** The store's zone and its rate, made again once a route has deleted either. */
async function shippingOf(
  merchant: Merchant,
): Promise<{ readonly shippingZoneId: string; readonly shippingRateId: string }> {
  const path = `/admin/v1/stores/${merchant.storeId}/shipping/zones`;
  const { cookie } = merchant;
  const zones = await call('GET', path, { cookie });
  let zone = (zones.body.data as { id: string; rates: { id: string }[] }[])[0];
  if (zone === undefined) {
    const body = { name: 'Home', countries: [{ countryCode: 'DE' }] };
    const created = await call('POST', path, { cookie, body });
    expect(created.status, created.text).toBe(201);
    zone = { id: String(created.body.id), rates: [] };
  }
  let rate = zone.rates[0];
  if (rate === undefined) {
    const body = { name: 'Standard', kind: 'flat', price: { amount: 490 } };
    const created = await call('POST', `${path}/${zone.id}/rates`, { cookie, body });
    expect(created.status, created.text).toBe(201);
    rate = { id: String(created.body.id) };
  }
  return { shippingZoneId: zone.id, shippingRateId: rate.id };
}

/** The store's tax rate, made again once a route has deleted it. */
async function taxRateOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/taxes/rates`;
  const { cookie } = merchant;
  const rates = await call('GET', path, { cookie });
  const existing = (rates.body.data as { id: string }[])[0];
  if (existing !== undefined) return existing.id;
  const body = { countryCode: 'DE', name: 'VAT', rate: '0.19' };
  const created = await call('POST', path, { cookie, body });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** An invoice of the platform that waits to be paid; made again once a route has withdrawn it. */
async function billingInvoiceOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/billing`;
  const { cookie } = merchant;
  const read = await call('GET', path, { cookie });
  expect(read.status, read.text).toBe(200);
  const billing = read.body as {
    openInvoice: { id: string } | null;
    plans: { id: string }[];
  };
  if (billing.openInvoice !== null) return billing.openInvoice.id;
  const body = { planId: billing.plans.at(-1)?.id, interval: 'month' };
  const chosen = await call('POST', `${path}/plan`, { cookie, body });
  expect(chosen.status, chosen.text).toBe(200);
  return (chosen.body.openInvoice as { id: string }).id;
}

/** A draft order with an item of its own (P6-WP7). */
async function draftOrderOf(merchant: Merchant): Promise<string> {
  const created = await call('POST', `/admin/v1/stores/${merchant.storeId}/draft-orders`, {
    cookie: merchant.cookie,
    body: {
      email: `${merchant.storeUuid}@example.com`,
      lines: [{ title: `Of ${merchant.storeId}`, quantity: 1, price: { amount: 100 } }],
    },
  });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** Where the store's orders are collected; made again once a route has deleted it. */
async function deliveryOptionOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/shipping/delivery-options`;
  const { cookie } = merchant;
  const options = await call('GET', path, { cookie });
  const existing = (options.body.data as { id: string }[])[0];
  if (existing !== undefined) return existing.id;
  const body = { kind: 'pickup', name: `At ${merchant.storeId}`, price: { amount: 0 } };
  const created = await call('POST', path, { cookie, body });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** A field of the store's own, made again once a route has deleted it. */
async function metafieldOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/metafield-definitions`;
  const { cookie } = merchant;
  const fields = await call('GET', path, { cookie });
  const existing = (fields.body.data as { id: string }[])[0];
  if (existing !== undefined) return existing.id;
  const body = {
    ownerType: 'product',
    key: 'care',
    type: 'text',
    name: merchant.storeId,
    description: '',
    rules: { min: null, max: null, choices: [] },
    isVisible: true,
  };
  const created = await call('POST', path, { cookie, body });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/**
 * A review of the product by the shopper of the store's order, which is made to be of this product:
 * the order is made once, and a product for every case.
 */
async function reviewOf(merchant: Merchant, orderId: string, productId: string): Promise<string> {
  const [order, product] = [decodeTypeId('ord', orderId), decodeTypeId('prod', productId)];
  if (!order.ok || !product.ok) throw new Error(`${orderId} ${productId}`);
  await system.query('update tenant.order_lines set product_id = $2 where order_id = $1', [
    order.value,
    product.value,
  ]);
  const { rows } = await system.query<{ id: Uuid }>(
    `insert into tenant.reviews (store_id, product_id, order_id, status, rating, title, body,
       author_name, suspicions, created_at, updated_at)
     values ($1, $2, $3, 'published', 5, '', $4, 'Sam', '{}', now(), now()) returning id`,
    [merchant.storeUuid, product.value, order.value, merchant.storeId],
  );
  return encodeTypeId('rev', rows[0]?.id ?? order.value);
}

/** The store's payment method, made again once a route has deleted it. */
async function paymentMethodOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/payments/providers`;
  const { cookie } = merchant;
  const methods = await call('GET', path, { cookie });
  const existing = (methods.body.data as { id: string }[])[0];
  if (existing !== undefined) return existing.id;
  const body = { provider: 'cash_on_delivery', displayName: 'Cash' };
  const created = await call('POST', path, { cookie, body });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** The store's segment, made again once a route has deleted it. */
async function segmentOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/segments`;
  const { cookie } = merchant;
  const segments = await call('GET', path, { cookie });
  const existing = (segments.body.data as { id: string }[])[0];
  if (existing !== undefined) return existing.id;
  const conditions = [{ field: 'ordersCount', relation: 'at_least', value: 0 }];
  const created = await call('POST', path, {
    cookie,
    body: { name: merchant.storeId, conditions },
  });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** The token of the link that a marketing email to the customer ends with. */
function marketingTokenOf(merchant: Merchant, customerId: string): string {
  const decoded = decodeTypeId('cus', customerId);
  if (!decoded.ok) throw new Error(`not a customer: ${customerId}`);
  const tokens = new KeyedMarketingTokens(env.PREVIEW_TOKEN_KEYS);
  return tokens.create(merchant.storeUuid, decoded.value);
}

interface OwnOrder {
  readonly orderId: string;
  readonly orderToken: string;
  readonly fulfillmentId: string;
  readonly returnUrl: string;
}

const ownOrders = new Map<string, OwnOrder>();

/** A shipment of the order, written directly: what the order is of needs no shipping. */
async function fulfillmentOf(orderId: string): Promise<string> {
  const order = decodeTypeId('ord', orderId);
  if (!order.ok) throw new Error(orderId);
  const { rows } = await system.query<{ id: Uuid }>(
    `insert into tenant.fulfillments (store_id, order_id, status, tracking_company,
       tracking_number, tracking_url, shipped_at, updated_at)
     select store_id, id, 'shipped', '', '', '', now(), now() from tenant.orders where id = $1
     returning id`,
    [order.value],
  );
  const [row] = rows;
  if (row === undefined) throw new Error(orderId);
  return encodeTypeId('ful', row.id);
}

/** An order of the store, of something free that does not ship, and where its payments return to. */
async function orderOf(merchant: Merchant) {
  const known = ownOrders.get(merchant.storeId);
  if (known !== undefined) return known;
  const headers = { [PUBLISHABLE_KEY_HEADER]: merchant.publishableKey };
  const product = await call('POST', `/admin/v1/stores/${merchant.storeId}/products`, {
    cookie: merchant.cookie,
    body: {
      title: 'Leaflet',
      status: 'active',
      variants: [{ price: { amount: 0 }, inventoryTracked: false, requiresShipping: false }],
    },
  });
  expect(product.status, product.text).toBe(201);
  const [variant] = product.body.variants as { id: string }[];
  const cart = await call('POST', '/storefront/v1/carts', {
    headers,
    body: { lines: [{ variantId: variant?.id, quantity: 1 }] },
  });
  const proved = { ...headers, [CART_TOKEN_HEADER]: String(cart.body.token) };
  const path = `/storefront/v1/carts/${String(cart.body.id)}`;
  await call('PATCH', path, { headers: proved, body: { email: 'reader@example.com' } });
  const completed = await call('POST', `${path}/complete`, { headers: proved, body: {} });
  expect(completed.status, completed.text).toBe(200);
  const store = await call('GET', '/storefront/v1/store', { headers });
  const listed = await call('GET', `/admin/v1/stores/${merchant.storeId}/orders`, {
    cookie: merchant.cookie,
  });
  const orderId = String((listed.body.data as { id: string }[])[0]?.id);
  const own = {
    orderId,
    fulfillmentId: await fulfillmentOf(orderId),
    orderToken: (completed.body.order as { statusToken: string }).statusToken,
    returnUrl: `https://${String(store.body.primaryDomain)}/checkout/return`,
  };
  ownOrders.set(merchant.storeId, own);
  return own;
}

/** The store's discount, made again once a route has deleted it. */
async function discountOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/discounts`;
  const { cookie } = merchant;
  const discounts = await call('GET', path, { cookie });
  const existing = (discounts.body.data as { id: string; code: string }[]).find(
    ({ code }) => code === 'TEN',
  );
  if (existing !== undefined) return existing.id;
  const body = { code: 'TEN', value: { kind: 'percentage', percentageBps: 1_000 } };
  const created = await call('POST', path, { cookie, body });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** A batch of unique codes of the discount that `discountOf` names, written as the system would. */
async function codeBatchOf(merchant: Merchant, discountId: string): Promise<string> {
  const decoded = decodeTypeId(ID_PREFIXES.discount, discountId);
  if (!decoded.ok) throw new Error(`not a discount: ${discountId}`);
  const batch = await system.query<{ id: Uuid }>(
    `with known as (
       select id from tenant.discount_code_batches where store_id = $1 and discount_id = $2 limit 1
     ), made as (
       insert into tenant.discount_code_batches (store_id, discount_id, prefix, created_at)
       select $1, $2, '', now() where not exists (select 1 from known)
       returning id
     )
     select id from known union all select id from made`,
    [merchant.storeUuid, decoded.value],
  );
  const id = batch.rows[0]?.id;
  if (id === undefined) throw new Error('no batch');
  // The store's name in the code, so that a leak would show.
  await system.query(
    `insert into tenant.discount_codes (store_id, batch_id, discount_id, code)
     values ($1, $2, $3, $4) on conflict do nothing`,
    [merchant.storeUuid, id, decoded.value, `ONCE-${merchant.storeId}`],
  );
  return encodeTypeId(ID_PREFIXES.discountCodeBatch, id);
}

/** A dispute of an order that staff recorded, written as the system would. */
async function disputeOf(merchant: Merchant, orderId: string): Promise<string> {
  const decoded = decodeTypeId(ID_PREFIXES.order, orderId);
  if (!decoded.ok) throw new Error(`not an order: ${orderId}`);
  const { rows } = await system.query<{ id: Uuid }>(
    `with known as (
       select id from tenant.payment_disputes where store_id = $1 and order_id = $2 limit 1
     ), made as (
       insert into tenant.payment_disputes
         (store_id, order_id, provider, status, reason, amount, currency_code, opened_at, updated_at)
       select $1, $2, 'manual', 'needs_response', 'other', 100, 'EUR', now(), now()
        where not exists (select 1 from known)
       returning id
     )
     select id from known union all select id from made`,
    [merchant.storeUuid, decoded.value],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('no dispute');
  return encodeTypeId(ID_PREFIXES.paymentDispute, id);
}

/** A saved view of the product list, made again once something deleted it. */
async function viewOf({ cookie, storeId }: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${storeId}/saved-views`;
  const listed = await call('GET', `${path}?list=products`, { cookie });
  const [known] = listed.body.data as { id: string }[];
  if (known !== undefined) return known.id;
  const made = await call('POST', path, {
    cookie,
    body: { list: 'products', name: 'Drafts', query: { status: 'draft' } },
  });
  expect(made.status, made.text).toBe(201);
  return String(made.body.id);
}

/** A saved section, made again once a route has deleted it. */
async function savedSectionOf({ cookie, storeId }: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${storeId}/saved-sections`;
  const listed = await call('GET', path, { cookie });
  const [known] = listed.body.data as { id: string }[];
  if (known !== undefined) return known.id;
  const made = await call('POST', path, {
    cookie,
    body: { name: 'Our promise', themeSlug: 'base', sections: [{ type: 'rich-text' }] },
  });
  expect(made.status, made.text).toBe(201);
  return String(made.body.id);
}

/** A role of the store's own, made again once a route has deleted it. */
async function roleOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/roles`;
  const { cookie } = merchant;
  const roles = await call('GET', path, { cookie });
  const own = (roles.body.data as { id: string; kind: string }[]).find(
    ({ kind }) => kind === 'custom',
  );
  if (own !== undefined) return own.id;
  const created = await call('POST', path, {
    cookie,
    body: { name: 'Packer', permissions: ['orders:read'] },
  });
  expect(created.status, created.text).toBe(201);
  return String(created.body.id);
}

/** A revision and a preview link of the merchant's published theme, made once where they can be. */
async function themeHistoryOf(
  merchant: Merchant,
  themeId: string,
): Promise<{ readonly revisionId: string; readonly linkId: string }> {
  const theme = `/admin/v1/stores/${merchant.storeId}/themes/${themeId}`;
  const { cookie } = merchant;
  const firstOf = async (path: string) => {
    const listed = await call('GET', `${theme}${path}`, { cookie });
    expect(listed.status, listed.text).toBe(200);
    return (listed.body.data as { id: string }[])[0]?.id;
  };
  let revisionId = await firstOf('/revisions');
  if (revisionId === undefined) {
    const settings = await call('GET', `${theme}/settings`, { cookie });
    const changed = await call('PUT', `${theme}/settings`, {
      cookie,
      headers: { 'if-match': etagOf(Number(settings.body.version)) },
      body: { settings: { colorAccent: '#0a0a0a' } },
    });
    expect(changed.status, changed.text).toBe(200);
    const publishing = await call('POST', `${theme}/publish`, { cookie });
    expect(publishing.status, publishing.text).toBe(200);
    revisionId = await firstOf('/revisions');
  }
  let linkId = await firstOf('/preview-links');
  if (linkId === undefined) {
    const made = await call('POST', `${theme}/preview-links`, {
      cookie,
      body: { expiresInDays: 1 },
    });
    expect(made.status, made.text).toBe(201);
    linkId = (made.body.link as { id: string }).id;
  }
  return { revisionId: revisionId ?? '', linkId };
}

/**
 * The merchant's identifiers for the fixture: the store, its owner as the member, a fresh open
 * invitation, a fresh media upload, a fresh product and a fresh export, so that a route that
 * revokes, deletes or cancels one leaves the next route its own; and its published theme, which
 * no route deletes, with the template of its home page.
 */
async function identifiers(merchant: Merchant): Promise<StoreIdentifiers> {
  const roles = await call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
    cookie: merchant.cookie,
  });
  expect(roles.status, roles.text).toBe(200);
  const [role] = roles.body.data as { id: string }[];
  const invited = await call('POST', `/admin/v1/stores/${merchant.storeId}/invitations`, {
    cookie: merchant.cookie,
    body: { email: `invitee-${randomUUID()}@example.com`, roleId: role?.id },
  });
  expect(invited.status).toBe(201);
  const upload = await call('POST', `/admin/v1/stores/${merchant.storeId}/media/uploads`, {
    cookie: merchant.cookie,
    body: { filename: 'lamp.png', contentType: 'image/png', byteSize: 1_000 },
  });
  expect(upload.status).toBe(201);
  const product = await call('POST', `/admin/v1/stores/${merchant.storeId}/products`, {
    cookie: merchant.cookie,
    // Shoppers can see it, so that the Storefront API has something to keep to its store.
    // Untracked, so that a cart can hold it.
    body: {
      title: 'Desk lamp',
      status: 'active',
      variants: [{ price: { amount: 500 }, inventoryTracked: false }],
    },
  });
  expect(product.status, product.text).toBe(201);
  const variantId = String((product.body.variants as { id: string }[])[0]?.id);
  const cart = await call('POST', '/storefront/v1/carts', {
    headers: { [PUBLISHABLE_KEY_HEADER]: merchant.publishableKey },
    body: { lines: [{ variantId, quantity: 1 }] },
  });
  expect(cart.status, cart.text).toBe(201);
  const customer = await call('POST', `/admin/v1/stores/${merchant.storeId}/customers`, {
    cookie: merchant.cookie,
    body: { email: `shopper-${randomUUID()}@example.com`, firstName: 'Sam' },
  });
  expect(customer.status, customer.text).toBe(201);
  const customerId = String(customer.body.id);
  const address = await call(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/customers/${customerId}/addresses`,
    {
      cookie: merchant.cookie,
      body: { address1: '1 Main St', postalCode: '10115', city: 'Berlin', countryCode: 'DE' },
    },
  );
  expect(address.status, address.text).toBe(201);
  const customerToken = await sessionOf(merchant, customerId);
  const collection = await call('POST', `/admin/v1/stores/${merchant.storeId}/collections`, {
    cookie: merchant.cookie,
    body: { title: 'Lamps', published: true },
  });
  expect(collection.status, collection.text).toBe(201);
  const job = await call('POST', `/admin/v1/stores/${merchant.storeId}/bulk-jobs`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: { kind: 'product_export', filters: {} },
  });
  expect(job.status, job.text).toBe(201);
  const [productId, collectionId] = [String(product.body.id), String(collection.body.id)];
  // The collection holds the product, so its products and the product list's filter show them.
  const filled = await call(
    'PUT',
    `/admin/v1/stores/${merchant.storeId}/collections/${collectionId}/products`,
    {
      cookie: merchant.cookie,
      headers: { 'if-match': etagOf(Number(collection.body.version)) },
      body: { productIds: [productId] },
    },
  );
  expect(filled.status, filled.text).toBe(200);
  const themes = await call('GET', `/admin/v1/stores/${merchant.storeId}/themes`, {
    cookie: merchant.cookie,
  });
  expect(themes.status, themes.text).toBe(200);
  const published = (themes.body.data as { id: string; role: string }[]).find(
    ({ role }) => role === 'published',
  );
  expect(published, 'the store was provisioned with a published theme').toBeDefined();
  const menus = await call('GET', `/admin/v1/stores/${merchant.storeId}/menus`, {
    cookie: merchant.cookie,
  });
  expect(menus.status, menus.text).toBe(200);
  const menuId = String((menus.body.data as { id: string }[])[0]?.id);
  // Beside the key its storefront sends, a spare one that a route may delete.
  const keysPath = `/admin/v1/stores/${merchant.storeId}/publishable-keys`;
  const keys = await call('GET', keysPath, { cookie: merchant.cookie });
  let publishableKeyId = (keys.body.data as { id: string }[]).at(1)?.id;
  if (publishableKeyId === undefined) {
    const key = await call('POST', keysPath, { cookie: merchant.cookie, body: { name: 'Spare' } });
    expect(key.status, key.text).toBe(201);
    publishableKeyId = String(key.body.id);
  }
  // Shoppers reach a policy once it has text.
  const policyPath = `/admin/v1/stores/${merchant.storeId}/policies/refund`;
  const read = await call('GET', policyPath, { cookie: merchant.cookie });
  const policy = await call('PUT', policyPath, {
    cookie: merchant.cookie,
    headers: { 'if-match': etagOf(Number(read.body.version)) },
    // Its own store's identifier, so that a leak would show.
    body: { bodyHtml: `<p>${merchant.storeId}</p>` },
  });
  expect(policy.status, policy.text).toBe(200);
  const { shippingZoneId, shippingRateId } = await shippingOf(merchant);
  // A feed that was made once: only its address is asked for.
  await system.query(
    `insert into tenant.product_feeds (store_id, channel, is_enabled, file_key, generated_at, created_at, updated_at)
     values ($1, 'google', true, $2, now(), now(), now())
     on conflict (store_id, channel) do nothing`,
    [merchant.storeUuid, `stores/${merchant.storeUuid}/feeds/google.xml`],
  );
  const order = await orderOf(merchant);
  const discountId = await discountOf(merchant);
  return {
    ...(await contentOf(merchant)),
    shippingZoneId,
    shippingRateId,
    taxRateId: await taxRateOf(merchant),
    draftOrderId: await draftOrderOf(merchant),
    invoiceId: await billingInvoiceOf(merchant),
    deliveryOptionId: await deliveryOptionOf(merchant),
    documentType: 'packing_slip',
    discountId,
    batchId: await codeBatchOf(merchant, discountId),
    roleId: await roleOf(merchant),
    savedViewId: await viewOf(merchant),
    savedSectionId: await savedSectionOf(merchant),
    disputeId: await disputeOf(merchant, order.orderId),
    paymentProviderId: await paymentMethodOf(merchant),
    code: 'TEN',
    ...order,
    metafieldDefinitionId: await metafieldOf(merchant),
    reviewId: await reviewOf(merchant, order.orderId, productId),
    apiTokenId: await apiTokenOf(merchant),
    ...(await webhookOf(merchant)),
    appInstallationId: await appInstallationOf(merchant),
    appId: await listedAppOf(merchant),
    publishableKeyId,
    productHandle: productId,
    collectionHandle: collectionId,
    menuId,
    // By identifier: every store has a `main-menu`.
    menuHandle: menuId,
    // Every store has the four types, its own text in each.
    policyType: 'refund',
    // A sitemap's kind of resource: each store's lists its own products.
    resource: 'products',
    // A type of email: each store's look like itself.
    type: 'order_confirmation',
    report: 'sales_by_day',
    channel: 'google',
    locale: 'en',
    cartId: String(cart.body.id),
    lineId: String((cart.body.lines as { id: string }[])[0]?.id),
    variantId,
    cartToken: String(cart.body.token),
    customerId,
    addressId: String(address.body.id),
    customerToken,
    segmentId: await segmentOf(merchant),
    token: marketingTokenOf(merchant, customerId),
    storeId: merchant.storeId,
    userId: merchant.userId,
    invitationId: String(invited.body.id),
    mediaId: (upload.body.media as { id: string }).id,
    productId,
    collectionId,
    jobId: (job.body.job as { id: string }).id,
    themeId: published?.id ?? '',
    ...(await themeHistoryOf(merchant, published?.id ?? '')),
    key: 'index',
  };
}

/** An app in the store; a new installation after a route took it out. */
async function appInstallationOf(merchant: Merchant): Promise<string> {
  const inStore = `/admin/v1/stores/${merchant.storeId}`;
  const cookie = merchant.cookie;
  const listed = await call('GET', `${inStore}/app-installations`, { cookie });
  const there = (listed.body.data as { id: string }[])[0]?.id;
  if (there !== undefined) return there;
  const redirectUri = 'https://app.example.com/callback';
  const made = await call('POST', `/admin/v1/organizations/${merchant.organizationId}/apps`, {
    cookie,
    body: {
      name: `App of ${merchant.storeId}`,
      storeId: merchant.storeId,
      permissions: ['products:read'],
      redirectUrls: [redirectUri],
      embedUrl: 'https://app.example.com/page',
    },
  });
  expect(made.status, made.text).toBe(201);
  const clientId = (made.body.app as { id: string }).id;
  const verifier = 'v'.repeat(43);
  const agreed = await call('POST', `${inStore}/app-authorizations`, {
    cookie,
    body: {
      clientId,
      redirectUri,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
    },
  });
  expect(agreed.status, agreed.text).toBe(201);
  const traded = await call('POST', '/oauth/v1/token', {
    body: {
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: made.body.clientSecret,
      code: new URL(String(agreed.body.redirectUrl)).searchParams.get('code'),
      redirect_uri: redirectUri,
      code_verifier: verifier,
    },
  });
  expect(traded.status, traded.text).toBe(200);
  return appInstallationOf(merchant);
}

/** The app in the store, listed in the marketplace as the console would have it. */
async function listedAppOf(merchant: Merchant): Promise<string> {
  await appInstallationOf(merchant);
  const path = `/admin/v1/stores/${merchant.storeId}/app-installations`;
  const { body } = await call('GET', path, { cookie: merchant.cookie });
  const appId = (body.data as { appId: string }[])[0]?.appId ?? '';
  const app = decodeTypeId('app', appId);
  if (!app.ok) throw new Error(`not an id: ${appId}`);
  await system.query(
    `insert into platform.app_submissions
       (id, organization_id, app_id, name, tagline, description, category, install_url,
        support_email, privacy_url, permissions, event_topics, status, note, decided_at,
        created_at, updated_at)
     select uuidv7(), organization_id, id, name, 'An app of a store',
            'It is there so that a store finds it in the marketplace, and nothing else.', 'other',
            'https://app.example.com/install', 'help@example.com',
            'https://app.example.com/privacy', permissions, event_topics, 'accepted', 'Good.',
            now(), now(), now()
     from platform.apps where id = $1
     on conflict do nothing`,
    [app.value],
  );
  return appId;
}

/** A webhook of the store with a delivery; new ones after a route deleted them. */
async function webhookOf(
  merchant: Merchant,
): Promise<{ readonly webhookId: string; readonly webhookDeliveryId: string }> {
  const path = `/admin/v1/stores/${merchant.storeId}/webhooks`;
  const listed = await call('GET', path, { cookie: merchant.cookie });
  expect(listed.status, listed.text).toBe(200);
  let webhookId = (listed.body.data as { id: string }[])[0]?.id;
  if (webhookId === undefined) {
    const made = await call('POST', path, {
      cookie: merchant.cookie,
      body: {
        name: `Of ${merchant.storeId}`,
        url: 'https://receiver.example/hooks',
        topics: ['product.updated'],
      },
    });
    expect(made.status, made.text).toBe(201);
    webhookId = (made.body.webhook as { id: string }).id;
  }
  const deliveries = await call('GET', `${path}/${webhookId}/deliveries`, {
    cookie: merchant.cookie,
  });
  const [delivery] = deliveries.body.data as { id: string }[];
  if (delivery !== undefined) return { webhookId, webhookDeliveryId: delivery.id };
  // Without a worker nothing is sent; a route may have switched the webhook off.
  await call('PATCH', `${path}/${webhookId}`, {
    cookie: merchant.cookie,
    body: { enabled: true },
  });
  const tested = await call('POST', `${path}/${webhookId}/test`, { cookie: merchant.cookie });
  expect(tested.status, tested.text).toBe(202);
  return { webhookId, webhookDeliveryId: String(tested.body.id) };
}

/** An API token of the store; a new one after a route revoked it. */
async function apiTokenOf(merchant: Merchant): Promise<string> {
  const path = `/admin/v1/stores/${merchant.storeId}/api-tokens`;
  const listed = await call('GET', path, { cookie: merchant.cookie });
  expect(listed.status, listed.text).toBe(200);
  const [token] = listed.body.data as { id: string }[];
  if (token !== undefined) return token.id;
  const made = await call('POST', path, {
    cookie: merchant.cookie,
    body: { name: `Of ${merchant.storeId}`, permissions: ['products:read'] },
  });
  expect(made.status, made.text).toBe(201);
  return (made.body.token as { id: string }).id;
}

/** A page, a blog with an article, and a redirect, published and named by the store. */
async function contentOf(merchant: Merchant) {
  const store = `/admin/v1/stores/${merchant.storeId}`;
  const make = async (suffix: string, body: object): Promise<string> => {
    const reply = await call('POST', `${store}${suffix}`, { cookie: merchant.cookie, body });
    expect(reply.status, reply.text).toBe(201);
    return String(reply.body.id);
  };
  const own = { title: `Of ${merchant.storeId}` };
  const pageId = await make('/pages', { ...own, published: true });
  // One of each will do where a store may have a few only; a route may have deleted it.
  const kept = async (suffix: string, body: () => object): Promise<string> => {
    const list = await call('GET', `${store}${suffix}`, { cookie: merchant.cookie });
    expect(list.status, list.text).toBe(200);
    const [, spare] = list.body.data as { id: string }[];
    return spare?.id ?? make(suffix, body());
  };
  await kept('/blogs', () => own);
  const blogId = await kept('/blogs', () => own);
  const domainId = await kept('/domains', () => ({
    hostname: `www.${randomUUID()}.localhost`,
  }));
  const articleId = await make(`/blogs/${blogId}/articles`, { ...own, published: true });
  const from = `/old-${randomUUID()}`;
  return {
    pageId,
    pageHandle: pageId,
    blogId,
    blogHandle: blogId,
    domainId,
    articleId,
    articleHandle: articleId,
    redirectId: await make('/redirects', { from, to: `/${merchant.storeId}` }),
  };
}

function leaked(text: string, merchant: Merchant): string[] {
  return merchant.markers.filter((marker) => text.includes(marker));
}

const STORE_ROUTES: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  (route) => storeScopeOf(route) !== null,
);
const exercised = new Set<string>();

async function attempt(testCase: IsolationCase): Promise<void> {
  const { route, channel, url: path, body, cartToken, customerToken } = testCase;
  const label = `${route.operationId} by ${channel}`;
  const options = {
    ...(body === undefined ? {} : { body }),
    headers: {
      // A route that requires a key gets a fresh one, so that the tenant's answer is what counts.
      ...(route.idempotency === 'required' ? { 'idempotency-key': randomUUID() } : {}),
      ...(cartToken === undefined ? {} : { [CART_TOKEN_HEADER]: cartToken }),
      ...(customerToken === undefined ? {} : { [CUSTOMER_TOKEN_HEADER]: customerToken }),
    },
  };
  const storefront = storeScopeOf(route) === 'storefront';
  const as = (merchant: Merchant) =>
    storefront
      ? {
          ...options,
          headers: { ...options.headers, [PUBLISHABLE_KEY_HEADER]: merchant.publishableKey },
        }
      : { ...options, cookie: merchant.cookie };
  if (channel === 'own') {
    const own = await call(route.method, path, as(victim));
    expect([401, 404], `${label}: the victim reaches its own store`).not.toContain(own.status);
    expect(own.status, label).toBeLessThan(500);
    return;
  }
  const attack = await call(route.method, path, as(attacker));
  expect(leaked(attack.text, victim), `${label}: nothing of the victim`).toEqual([]);
  expect(attack.status, label).toBeLessThan(500);
  if (channel === 'path') {
    if (namesStoreResource(route)) {
      expect(attack.status, `${label}: 404, never a detailed 403`).toBe(404);
      expect(attack.body.code).toBe('not_found');
    }
    // A session is of one store (P4-WP3 Verify); signing out answers the same for any token.
    if (route.customerToken === true && route.operationId !== 'signOutCustomer') {
      expect(attack.status, `${label}: no session on this store`).toBe(401);
    }
    const anonymous = await call(route.method, path, options);
    expect(anonymous.status, `${label} without a credential`).toBe(401);
    expect(leaked(anonymous.text, victim)).toEqual([]);
  }
}

describe('routes of a store (P1.3.4, P1.3.6)', () => {
  it('has a route of a store to exercise, and none the fixture cannot', async () => {
    const { problems } = buildIsolationCases(
      ROUTE_CONTRACTS,
      await identifiers(victim),
      await identifiers(attacker),
    );

    expect(problems).toEqual([]);
    expect(STORE_ROUTES.length).toBeGreaterThan(0);
  });

  it.each(STORE_ROUTES.map((route) => [route.operationId, route] as const))(
    '%s keeps the attacker out of the victim’s store',
    async (operationId, route) => {
      const { cases } = buildIsolationCases(
        [route],
        await identifiers(victim),
        await identifiers(attacker),
      );
      expect(cases.map(({ channel }) => channel)).toEqual(expect.arrayContaining(['path', 'own']));
      for (const testCase of cases) await attempt(testCase);
      exercised.add(operationId);
    },
  );

  it('exercised every route of a store (completeness gate)', () => {
    expect([...exercised].sort()).toEqual(
      STORE_ROUTES.map(({ operationId }) => operationId).sort(),
    );
  });

  it('answers an unknown store exactly like another merchant’s', async () => {
    const unknown = `store_${'0'.repeat(26)}`;
    const missing = await call('GET', `/admin/v1/stores/${unknown}`, { cookie: attacker.cookie });
    const foreign = await call('GET', `/admin/v1/stores/${victim.storeId}`, {
      cookie: attacker.cookie,
    });

    expect(missing.status).toBe(404);
    expect({ ...foreign.body, instance: undefined, requestId: undefined }).toEqual({
      ...missing.body,
      instance: undefined,
      requestId: undefined,
    });
  });
});

/** The store's counters, with the application's store filter. */
class Counters extends TenantRepository {
  list(): Promise<{ storeId: string; key: string }[]> {
    return this.tx
      .select({ storeId: storeCounters.storeId, key: storeCounters.key })
      .from(storeCounters)
      .where(this.ofStore(storeCounters.storeId));
  }

  ofOtherStore(storeId: Uuid): Promise<{ storeId: string }[]> {
    return this.tx
      .select({ storeId: storeCounters.storeId })
      .from(storeCounters)
      .where(and(this.ofStore(storeCounters.storeId), eq(storeCounters.storeId, storeId)));
  }

  bump(storeId: Uuid): Promise<{ storeId: string }[]> {
    return this.tx
      .update(storeCounters)
      .set({ value: sql`${storeCounters.value} + 1000` })
      .where(and(this.ofStore(storeCounters.storeId), eq(storeCounters.storeId, storeId)))
      .returning({ storeId: storeCounters.storeId });
  }

  async plant(storeId: Uuid): Promise<void> {
    await this.tx.insert(storeCounters).values({ storeId, key: 'invoice_number', value: 99 });
  }
}

/** The same repository with the application's store filter removed: only row-level security is left. */
class UnfilteredCounters extends Counters {
  protected override ofStore(): SQL {
    return sql`true`;
  }
}

function as(merchant: Merchant): StoreContext {
  return { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'isolation test' } };
}

async function countersAsSystem(): Promise<Map<string, number>> {
  const { rows } = await system.query<{ store_id: string; value: string }>(
    `select store_id, sum(value)::text as value from tenant.store_counters
      where store_id = any($1) group by store_id`,
    [[victim.storeUuid, attacker.storeUuid]],
  );
  return new Map(rows.map((row) => [row.store_id, Number(row.value)]));
}

/** The SQLSTATE of a failed query, through drizzle's wrapper. */
function sqlState(error: unknown): unknown {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  return typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'code') : undefined;
}

describe('the database layer alone (P1.3.5)', () => {
  it('keeps the other store out when the application filter is removed', async () => {
    const before = await countersAsSystem();
    expect(before.get(victim.storeUuid)).toBeDefined();

    const seen = await units.run(as(attacker), async () => {
      const unfiltered = new UnfilteredCounters(units.scope);
      return {
        all: await unfiltered.list(),
        victims: await unfiltered.ofOtherStore(victim.storeUuid),
        bumped: await unfiltered.bump(victim.storeUuid),
      };
    });

    expect(new Set(seen.all.map(({ storeId }) => storeId))).toEqual(new Set([attacker.storeUuid]));
    expect(seen.victims).toEqual([]);
    expect(seen.bumped).toEqual([]);
    expect(await countersAsSystem()).toEqual(before);
  });

  it('refuses to write a row of the other store', async () => {
    const planted = units.run(as(attacker), () =>
      new UnfilteredCounters(units.scope).plant(victim.storeUuid),
    );

    const error: unknown = await planted.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    // 42501: new row violates row-level security policy.
    expect(sqlState(error)).toBe('42501');
  });

  it('sees the same rows with and without the filter inside the store', async () => {
    const [filtered, unfiltered] = await units.run(as(victim), async () => [
      await new Counters(units.scope).list(),
      await new UnfilteredCounters(units.scope).list(),
    ]);

    // The numbers of its orders, its invoices and its draft orders.
    expect(filtered).toHaveLength(3);
    expect(unfiltered).toEqual(filtered);
  });
});

const countJob = defineTenantJob({
  queue: 'sample',
  name: 'sample.count_counters',
  data: z.object({}),
});

/** A careless tenant job: it lists counters without the application's store filter. */
class CountCounters extends TenantJobProcessor<typeof countJob.data> {
  readonly job = countJob;
  readonly #units: UnitOfWork;

  constructor(unitOfWork: UnitOfWork) {
    super(unitOfWork);
    this.#units = unitOfWork;
  }

  protected processInStore(): Promise<string[]> {
    return new UnfilteredCounters(this.#units.scope)
      .list()
      .then((rows) => [...new Set(rows.map(({ storeId }) => storeId))]);
  }
}

describe('background jobs (P1.3.3)', () => {
  it('carry the store of the unit that enqueued them, and act only on it', async () => {
    const added: unknown[] = [];
    const queue: JobQueue = {
      name: 'sample',
      add: (_name, data) => {
        added.push(data);
        return Promise.resolve({ id: String(added.length) });
      },
    };
    await units.run(as(attacker), () => enqueueTenantJob(queue, units, countJob, {}));
    const dispatch = createJobDispatcher([new CountCounters(units)], logger);

    const stores = await dispatch({
      id: '1',
      name: countJob.name,
      data: added[0],
      queueName: 'sample',
      attemptsMade: 0,
    });

    expect(added).toEqual([{ storeId: attacker.storeUuid, data: {} }]);
    expect(stores).toEqual([attacker.storeUuid]);
  });
});
