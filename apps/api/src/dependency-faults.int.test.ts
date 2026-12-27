// Fault injection for what the platform depends on (P7.7.5; system architecture §15): the database
// away and back, as in a failover, the search engine down or silent, the mail server refusing.
// Payments and Valkey are in payment-faults.int.test.ts. What must hold: a clear answer meanwhile,
// nothing half done, and everything working again without anybody restarting a process.
import { PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, startHarness } from '../test/api-harness.ts';
import { type FaultProxy, startFaultProxy } from '../test/fault-proxy.ts';
import { openTestShop, type TestShop } from '../test/test-shop.ts';

const { database, search } = inject('testServices');

let harness: Harness;
let system: Pool;
let shop: TestShop;
let databaseProxy: FaultProxy;
let searchProxy: FaultProxy;

beforeAll(async () => {
  if (search === undefined) throw new Error('This suite needs the search engine');
  databaseProxy = await startFaultProxy(database.runtime);
  searchProxy = await startFaultProxy(search.url);
  harness = await startHarness({
    databaseUrl: databaseProxy.url,
    searchUrl: searchProxy.url,
  });
  system = new Pool({ connectionString: database.system });
  shop = await openTestShop(harness, system, 'outages');
});

afterAll(async () => {
  await databaseProxy.restore();
  await searchProxy.restore();
  await system.end();
  await harness.close();
  await databaseProxy.close();
  await searchProxy.close();
});

beforeEach(() => harness.resetRateLimits());

describe('the database is away (a failover)', () => {
  it('answers at once that it cannot, orders nothing by halves, and goes on by itself', async () => {
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    await databaseProxy.cut();
    try {
      expect((await harness.call('GET', '/readyz')).status).toBe(503);
      const started = performance.now();
      const reply = await shop.completeWithCash(cart);
      expect(reply.status).toBeGreaterThanOrEqual(500);
      // Within the time a shopper waits, and saying nothing of the inside.
      expect(performance.now() - started).toBeLessThan(10_000);
      expect(reply.text).not.toMatch(/ECONNREFUSED|postgres/i);
    } finally {
      await databaseProxy.restore();
    }

    await vi.waitFor(async () => {
      expect((await harness.call('GET', '/readyz')).status).toBe(200);
    }, 20_000);
    const before = await shop.outcome(cart, variantId);
    expect(before).toMatchObject({ orders: 0, committed: 0 });
    const reply = await shop.completeWithCash(cart);
    expect(reply.body, reply.text).toMatchObject({ status: 'completed' });
    expect(await shop.outcome(cart, variantId)).toMatchObject({ orders: 1, committed: 1 });
  }, 60_000);

  it('the worker hands on what happened, once it is back', async () => {
    const cart = await shop.readyCart(await shop.variant(5));
    expect((await shop.completeWithCash(cart)).body).toMatchObject({ status: 'completed' });
    await databaseProxy.cut();
    await databaseProxy.restore();

    await vi.waitFor(async () => {
      const { rows } = await system.query(
        `SELECT count(*)::int AS waiting FROM platform.outbox_events
          WHERE store_id = $1 AND published_at IS NULL`,
        [shop.store.storeUuid],
      );
      expect(rows).toEqual([{ waiting: 0 }]);
    }, 40_000);
  }, 60_000);
});

describe('the search engine is away', () => {
  it.each(['cut', 'freeze'] as const)(
    'a store sells without it, and is found again afterwards (%s)',
    async (fault) => {
      const { key } = (await shop.admin('POST', '/publishable-keys', {
        name: `outage ${fault}`,
      })) as { key: string };
      const headers = { [PUBLISHABLE_KEY_HEADER]: key };
      const variantId = await shop.variant(5);
      await searchProxy[fault]();
      try {
        const searched = await harness.call('GET', '/storefront/v1/search?q=lamp', { headers });
        expect(searched.status).toBe(503);
        const listed = await harness.call('GET', '/storefront/v1/products', { headers });
        expect(listed.status, listed.text).toBe(200);
        const cart = await shop.readyCart(variantId);
        const reply = await shop.completeWithCash(cart);
        expect(reply.body, reply.text).toMatchObject({ status: 'completed' });
      } finally {
        await searchProxy.restore();
      }
      await vi.waitFor(async () => {
        const searched = await harness.call('GET', '/storefront/v1/search?q=lamp', { headers });
        expect(searched.status, searched.text).toBe(200);
      }, 20_000);
    },
    90_000,
  );
});

describe('the mail server refuses', () => {
  it('an email goes out later, once, and nobody waits for it', async () => {
    harness.emailFailures.push(
      Object.assign(new Error('421 try again later'), { responseCode: 421 }),
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    );
    const { email } = await harness.merchantWithStore('mail-outage');

    await vi.waitFor(() => {
      expect(harness.sent.filter(({ to }) => to === email)).toHaveLength(1);
    }, 60_000);
    expect(harness.emailFailures).toEqual([]);
  }, 90_000);
});
