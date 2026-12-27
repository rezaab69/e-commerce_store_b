// The life of a store (Verify of P7-WP3; TEN-006, TEN-009, BIL-005) against PostgreSQL: every state
// and the way back from each, what a store out of service still answers, and the deletion of a
// closed one. The worker's subscribers and jobs run for real; time passes by moving the dates back.
import { randomUUID } from 'node:crypto';

import { systemClock } from '@sb/core';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { API_ENV } from './runtime/tokens.ts';
import { S3ObjectStorage, storageSettingsOf } from './runtime/storage/s3-object-storage.ts';
import type { ApiEnv } from './env.ts';
import { MeilisearchEngine } from './modules/search/infrastructure/meilisearch-engine.ts';
import { openTestShop } from '../test/test-shop.ts';
import { SubscriptionBilling } from './modules/billing/application/subscription-billing.ts';
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';
import { StoreDeletionProcessor } from './system/store-deletion.ts';
import { StoreStatusChanger } from './system/store-status.ts';
import { DELETED_PLATFORM_TABLES, DELETED_TABLES } from './system/store-tables.ts';
import { createDatabase } from '@sb/db';

const { database } = inject('testServices');
const system = new pg.Pool({ connectionString: database.system });
const runtime = createDatabase({
  url: database.runtime,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});

let harness: Harness;
let starter: string;

const call = (store: Merchant, method: string, path: string, body?: unknown) =>
  harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    ...(path === '/bulk-jobs' ? { headers: { 'idempotency-key': randomUUID() } } : {}),
    ...(body === undefined ? {} : { body }),
  });

const stateOf = async (store: Merchant) => {
  const { rows } = await system.query<{ status: string; suspended_by: string | null }>(
    'select status, suspended_by from platform.stores where id = $1',
    [store.storeUuid],
  );
  return rows[0];
};

/** The worker has followed the subscription to this state. */
const reaches = (store: Merchant, status: string, suspendedBy: string | null = null) =>
  vi.waitFor(
    async () => {
      expect(await stateOf(store)).toEqual({ status, suspended_by: suspendedBy });
    },
    { timeout: 20_000, interval: 100 },
  );

/** Days pass for the subscription, and the worker looks at it. */
async function pass(store: Merchant, days: number): Promise<void> {
  await system.query(
    `update platform.subscriptions
        set trial_ends_at = trial_ends_at - $2::int * interval '1 day',
            current_period_start = current_period_start - $2::int * interval '1 day',
            current_period_end = current_period_end - $2::int * interval '1 day',
            past_due_at = past_due_at - $2::int * interval '1 day'
      where store_id = $1`,
    [store.storeUuid, days],
  );
  await harness.api.get(SubscriptionBilling, { strict: false }).tick(store.storeUuid);
}

async function pay(store: Merchant): Promise<void> {
  const chosen = await call(store, 'POST', '/billing/plan', { planId: starter, interval: 'month' });
  expect(chosen.status, chosen.text).toBe(200);
  const { id } = chosen.body.openInvoice as { id: string };
  const page = await call(store, 'POST', `/billing/invoices/${id}/payment`);
  expect(page.status, page.text).toBe(200);
  fakeBank.pay([...fakeBank.payments.values()].at(-1)?.ref ?? '');
  const confirmed = await call(store, 'POST', `/billing/invoices/${id}/payment/confirm`);
  expect(confirmed.body.outcome, confirmed.text).toBe('paid');
}

const close = (store: Merchant) => call(store, 'POST', '/close', { confirmation: store.handle });
const byStaff = (store: Merchant, to: 'active' | 'suspended') =>
  new StoreStatusChanger(runtime.db, 'stores.localhost', systemClock).change({
    storeId: store.storeUuid,
    to,
    reason: 'A test',
    operator: 'test',
  });

const emailsTo = (store: Merchant, part: string) =>
  harness.sent.filter(({ subject, to }) => to === store.email && subject.includes(part));

beforeAll(async () => {
  harness = await startHarness();
  const any = await harness.merchantWithStore('life-plans');
  const { body } = await call(any, 'GET', '/billing');
  starter = (body.plans as { id: string; code: string }[]).find(
    ({ code }) => code === 'starter',
  )!.id;
});

beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  await harness.close();
  await runtime.close();
  await system.end();
});

describe('every state, and the way back (TEN-006)', () => {
  it('trial → past due → suspended → active, by paying', async () => {
    const store = await harness.merchantWithStore('life-unpaid');
    expect(await stateOf(store)).toEqual({ status: 'trial', suspended_by: null });

    await pass(store, 15);
    await reaches(store, 'past_due');
    const { body } = await call(store, 'GET', '/billing');
    const stops = (body.subscription as { stopsAt: string }).stopsAt;
    expect(Date.parse(stops) - systemClock.now().getTime()).toBeGreaterThan(6 * 24 * 3_600_000);
    // Everything works while payment is awaited.
    expect((await call(store, 'PATCH', '', { name: 'Still open' })).status).toBe(200);

    await pass(store, 8);
    await reaches(store, 'suspended', 'billing');
    await vi.waitFor(() => {
      expect(emailsTo(store, 'is closed to shoppers')).toHaveLength(1);
    });

    await pay(store);
    await reaches(store, 'active');
  });

  it('trial → active, and past due → active, by paying', async () => {
    const store = await harness.merchantWithStore('life-paid');
    await pay(store);
    await reaches(store, 'active');

    await pass(store, 14 + 31 + 1);
    await reaches(store, 'past_due');
    await vi.waitFor(() => {
      expect(emailsTo(store, 'is not paid for')).toHaveLength(1);
    });
    const { openInvoice } = (await call(store, 'GET', '/billing')).body as {
      openInvoice: { id: string };
    };
    await call(store, 'POST', `/billing/invoices/${openInvoice.id}/payment`);
    fakeBank.pay([...fakeBank.payments.values()].at(-1)?.ref ?? '');
    await call(store, 'POST', `/billing/invoices/${openInvoice.id}/payment/confirm`);
    await reaches(store, 'active');
  });

  it('suspended by staff: only staff bring it back', async () => {
    const store = await harness.merchantWithStore('life-staff');
    expect((await byStaff(store, 'suspended')).ok).toBe(true);
    await pay(store);
    // The worker has handled the payment when the plan is there; the store has to stay.
    await call(store, 'GET', '/billing');
    await close(store);
    const reopened = await call(store, 'POST', '/reopen');
    expect(reopened.body).toMatchObject({ status: 'suspended', suspendedBy: 'platform' });

    expect((await byStaff(store, 'active')).ok).toBe(true);
    expect(await stateOf(store)).toEqual({ status: 'active', suspended_by: null });
  });

  it('closed → where its subscription puts it', async () => {
    const running = await harness.merchantWithStore('life-close');
    const refused = await call(running, 'POST', '/close', { confirmation: 'another' });
    expect(refused.status).toBe(422);
    const closed = await close(running);
    expect(closed.status, closed.text).toBe(200);
    expect(closed.body).toMatchObject({ status: 'closed', suspendedBy: null });
    const days = Date.parse(String(closed.body.deletesAt)) - systemClock.now().getTime();
    expect(Math.round(days / (24 * 3_600_000))).toBe(30);
    await vi.waitFor(() => {
      expect(emailsTo(running, 'You closed')).toHaveLength(1);
    });
    expect((await call(running, 'POST', '/reopen')).body).toMatchObject({
      status: 'active',
      deletesAt: null,
    });

    const unpaid = await harness.merchantWithStore('life-close-unpaid');
    await pass(unpaid, 15);
    await pass(unpaid, 8);
    await reaches(unpaid, 'suspended', 'billing');
    await close(unpaid);
    expect((await call(unpaid, 'POST', '/reopen')).body).toMatchObject({
      status: 'suspended',
      suspendedBy: 'billing',
    });
    await pay(unpaid);
    await reaches(unpaid, 'active');
  });

  it('closed for 30 days: nobody brings it back', async () => {
    const store = await harness.merchantWithStore('life-late');
    await close(store);
    await system.query(
      `update platform.stores set closed_at = closed_at - interval '30 days' where id = $1`,
      [store.storeUuid],
    );
    expect((await call(store, 'POST', '/reopen')).status).toBe(409);
  });
});

describe('out of service (TEN-006)', () => {
  it('can be read, exported and paid for, and not changed', async () => {
    const store = await harness.merchantWithStore('life-read');
    await byStaff(store, 'suspended');

    const refused = await call(store, 'POST', '/products', { title: 'A lamp' });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      code: 'store_out_of_service',
      meta: { status: 'suspended' },
    });
    expect((await call(store, 'GET', '/products')).status).toBe(200);
    expect(
      (await call(store, 'POST', '/billing/plan', { planId: starter, interval: 'month' })).status,
    ).toBe(200);
    const exported = await call(store, 'POST', '/bulk-jobs', { kind: 'product_export' });
    expect(exported.status, exported.text).toBeLessThan(300);

    await close(store);
    // Nobody pays for a closed store; its owner reopens it first.
    const paid = await call(store, 'POST', '/billing/plan', { planId: starter, interval: 'month' });
    expect(paid.body.code).toBe('store_out_of_service');
    expect((await call(store, 'GET', '/orders')).status).toBe(200);
    const again = await call(store, 'POST', '/bulk-jobs', { kind: 'customer_export' });
    expect(again.status, again.text).toBeLessThan(300);
    const me = await harness.call('GET', '/admin/v1/me', { cookie: store.cookie });
    expect(me.body.stores).toMatchObject([{ status: 'closed', suspendedBy: 'platform' }]);
  });
});

describe('the deletion of a closed store (TEN-009, security §9)', () => {
  const run = () => harness.worker.get(StoreDeletionProcessor, { strict: false }).process();
  const countOf = async (schema: string, table: string, store: Merchant) => {
    const { rows } = await system.query<{ count: number }>(
      `select count(*)::int as count from ${schema}.${table} where store_id = $1`,
      [store.storeUuid],
    );
    return rows[0]?.count;
  };

  it('leaves nothing of the store but what the law keeps, and nothing of another is touched', async () => {
    const shop = await openTestShop(harness, system, 'life-end');
    const { store } = shop;
    const cart = await shop.readyCart(await shop.variant(3));
    expect((await shop.completeWithCash(cart)).status).toBe(200);
    const env = harness.api.get<ApiEnv>(API_ENV, { strict: false });
    const storage = new S3ObjectStorage(storageSettingsOf(env));
    const files = [store, await harness.merchantWithStore('life-files')].map(
      ({ storeUuid }) => `stores/${storeUuid}/media/one/original`,
    );
    for (const key of files) await storage.write(key, new Uint8Array([1]), 'image/png');
    const engine = new MeilisearchEngine({
      url: env.MEILISEARCH_URL,
      apiKey: env.MEILISEARCH_API_KEY,
    });
    const found = (each: Merchant) =>
      engine.count(`${env.SEARCH_INDEX_PREFIX}_products`, each.storeUuid);
    const other = await harness.merchantWithStore('life-other');
    for (const each of [store, other]) {
      const added = await call(each, 'POST', '/sample-data');
      expect(added.status, added.text).toBe(201);
    }
    await system.query(
      `insert into tenant.payment_provider_configs
         (store_id, provider, mode, display_name, is_enabled, position, credentials_encrypted,
          credentials_key_id, credentials_hint, settings, created_at, updated_at)
       values ($1, 'zarinpal', 'live', 'Zarinpal', true, 1, 'sealed', 'k1', '1234', '{}', now(), now())`,
      [store.storeUuid],
    );

    await vi.waitFor(
      async () => {
        expect(await found(store)).toBeGreaterThan(0);
        expect(await found(other)).toBeGreaterThan(0);
      },
      { timeout: 20_000, interval: 200 },
    );
    const products = await countOf('tenant', 'products', store);

    await close(store);
    await run();
    expect(await countOf('tenant', 'products', store)).toBe(products);

    await system.query(
      `update platform.stores set closed_at = closed_at - interval '30 days' where id = $1`,
      [store.storeUuid],
    );
    await run();

    for (const table of DELETED_TABLES) {
      expect(await countOf('tenant', table, store), table).toBe(0);
    }
    for (const table of DELETED_PLATFORM_TABLES) {
      expect(await countOf('platform', table, store), table).toBe(0);
    }
    expect(await Promise.all(files.map((key) => storage.read(key, 10)))).toEqual([
      null,
      new Uint8Array([1]),
    ]);
    storage.close();
    expect(await found(store)).toBe(0);
    expect(await found(other)).toBeGreaterThan(0);
    expect(await countOf('tenant', 'orders', store)).toBe(1);
    expect(await countOf('tenant', 'order_lines', store)).toBe(1);
    const { rows } = await system.query(
      `select is_enabled, credentials_encrypted, credentials_hint
         from tenant.payment_provider_configs where store_id = $1 and provider = 'zarinpal'`,
      [store.storeUuid],
    );
    expect(rows).toEqual([
      { is_enabled: false, credentials_encrypted: null, credentials_hint: null },
    ]);
    const { rows: audited } = await system.query(
      `select action from platform.audit_logs where store_id = $1 and action = 'store.data_deleted'`,
      [store.storeUuid],
    );
    expect(audited).toHaveLength(1);

    expect((await call(store, 'GET', '')).status).toBe(404);
    const me = await harness.call('GET', '/admin/v1/me', { cookie: store.cookie });
    expect(me.body.stores).toEqual([]);
    expect(await countOf('tenant', 'products', other)).toBe(6);

    // Ten years on, the rest goes as well.
    await system.query(
      `update platform.stores set deleted_at = deleted_at - interval '10 years' where id = $1`,
      [store.storeUuid],
    );
    await run();
    expect(await countOf('tenant', 'payment_provider_configs', store)).toBe(0);
    expect(await countOf('tenant', 'orders', store)).toBe(0);
  });
});
