// Tracking settings, consent and product feeds end to end (P6-WP5): HTTP into the API, the worker's
// jobs, with PostgreSQL, Valkey and object storage in containers.
import { randomUUID } from 'node:crypto';

import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { ConsentRecords } from './application/consent.ts';

const { database } = inject('testServices');
const EVENTUALLY = { timeout: 20_000, interval: 100 };
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile Safari/604.1';

let harness: Harness;
let system: Pool;
let store: Merchant;
let key: string;

const admin = (method: string, path: string, body?: unknown, version?: number) =>
  harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers: {
      'idempotency-key': randomUUID(),
      ...(version === undefined ? {} : { 'if-match': etagOf(version) }),
    },
    ...(body === undefined ? {} : { body }),
  });

const shop = (method: string, path: string, body?: unknown) =>
  harness.call(method, `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: key, 'user-agent': PHONE },
    ...(body === undefined ? {} : { body }),
  });

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('tracked');
  key = String((await admin('POST', '/publishable-keys', { name: 'Headless' })).body.key);
}, 120_000);

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('Settings → Tracking & consent (SFR-011, SFR-012)', () => {
  it('takes identifiers and nothing that could be a script, and tells the storefront', async () => {
    const { body } = await admin('GET', '/settings/tracking');
    const version = Number(body.version);
    for (const googleAnalyticsId of ['UA-123', "G-1');alert(1)//", '<script>']) {
      const refused = await admin('PATCH', '/settings/tracking', { googleAnalyticsId }, version);
      expect(refused.status).toBe(422);
    }
    const tracking = {
      consent: 'everywhere',
      googleAnalyticsId: 'G-ABCD1234',
      metaPixelId: '123456789012345',
      tagManagerId: 'GTM-ABC123',
    };
    const saved = await admin('PATCH', '/settings/tracking', tracking, version);
    expect(saved).toMatchObject({ status: 200, body: tracking });
    expect((await admin('PATCH', '/settings/tracking', {}, version)).status).toBe(412);
    expect((await shop('GET', '/store')).body.tracking).toEqual(tracking);
  });
});

describe('the choice of a visitor (SFR-011)', () => {
  const choose = (analytics: boolean) =>
    shop('POST', '/consent', {
      consentId: randomUUID(),
      analytics,
      marketing: false,
      region: 'opt_in',
      version: 1,
    });
  const events = async () =>
    (
      await system.query<{ type: string }>(
        'select type from tenant.analytics_events where store_id = $1',
        [store.storeUuid],
      )
    ).rows;

  it('is kept, and ends the visit of whoever refuses', async () => {
    expect((await choose(true)).status).toBe(204);
    await shop('POST', '/events', { type: 'page_view', path: '/' });
    expect(await events()).toHaveLength(1);
    expect((await choose(false)).status).toBe(204);
    // What the server alone would tell of them belongs to no visit any more.
    await shop('POST', '/events', { type: 'add_to_cart', path: '/cart' });
    expect(await events()).toHaveLength(1);
    const { rows } = await system.query<{ analytics: boolean; region: string }>(
      'select analytics, region from tenant.consent_records where store_id = $1 order by id',
      [store.storeUuid],
    );
    expect(rows).toEqual([
      { analytics: true, region: 'opt_in' },
      { analytics: false, region: 'opt_in' },
    ]);
  });

  it('is kept for two years', async () => {
    await system.query(
      `update tenant.consent_records set created_at = now() - interval '731 days'
        where store_id = $1 and analytics`,
      [store.storeUuid],
    );
    const context = { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } } as const;
    const records = harness.worker.get(ConsentRecords, { strict: false });
    const removed = await harness.worker
      .get(UnitOfWork, { strict: false })
      .run(context, () => records.cleanUp());
    expect(removed).toBe(1);
  });
});

describe('product feeds (MKT-002, P6.5.4)', () => {
  it('are made by the worker once turned on, and read at an address of the store', async () => {
    await admin('POST', '/products', {
      title: 'Mug & saucer',
      status: 'active',
      variants: [{ price: { amount: 1_000 }, inventoryTracked: false }],
    });
    expect((await shop('GET', '/product-feeds/google')).status).toBe(404);
    const on = await admin('PUT', '/product-feeds/google', { enabled: true });
    expect(on).toMatchObject({ status: 200, body: { enabled: true, generatedAt: null } });
    expect(String(on.body.url)).toMatch(/^https?:\/\/.+\/feeds\/google\.xml$/);

    const file = await vi.waitFor(async () => {
      const reply = await shop('GET', '/product-feeds/google');
      expect(reply.status).toBe(200);
      return reply.body;
    }, EVENTUALLY);
    const answer = await fetch(String(file.url));
    expect(answer.headers.get('content-type')).toContain('application/xml');
    const xml = await answer.text();
    // Without an image the channel would refuse it.
    expect(xml).not.toContain('<item>');
    expect(xml).toContain('xmlns:g="http://base.google.com/ns/1.0"');
    expect((await admin('GET', '/product-feeds')).body.data).toMatchObject([
      { channel: 'google', enabled: true, items: 0, skipped: 1, failedAt: null },
      { channel: 'meta', enabled: false },
    ]);

    await admin('PUT', '/product-feeds/google', { enabled: false });
    expect((await shop('GET', '/product-feeds/google')).status).toBe(404);
  });
});
