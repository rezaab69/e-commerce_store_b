// The upgrade and downgrade matrix (Verify of P7-WP1; BIL-006): a store that uses more than a
// smaller plan allows moves to it and back. Below its plan nothing is deleted or hidden, only
// adding more is refused, naming the entitlement; back on the larger plan everything works again.
import { randomUUID } from 'node:crypto';

import { type Entitlements, METERED_LIMITS } from '@sb/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { EntitlementsService, PlanCatalog, type PlanRecord } from './modules/billing/index.ts';

const services = inject('testServices');
const system = new pg.Pool({ connectionString: services.database.system });
const SUFFIX = randomUUID().slice(0, 8);

const LARGE: Entitlements = {
  'stores.max': 4,
  'staff.max': 5,
  'products.max': 10,
  'storage.max_bytes': 1_000_000,
  'themes.max_instances': 5,
  'domains.custom': true,
  'discounts.automatic': true,
  'checkout.abandoned_recovery': true,
  'analytics.reports': true,
  'api.access': true,
  'branding.remove_badge': true,
  transaction_fee_bps: 0,
  'support.level': 'priority',
};
const SMALL: Entitlements = {
  ...LARGE,
  'stores.max': 1,
  'staff.max': 1,
  'products.max': 1,
  'storage.max_bytes': 100,
  'themes.max_instances': 1,
  'domains.custom': false,
  'discounts.automatic': false,
  'analytics.reports': false,
};

type Reply = Awaited<ReturnType<Harness['call']>>;

let harness: Harness;
let merchant: Merchant;
let large: PlanRecord;
let small: PlanRecord;

const call = (method: string, path: string, body?: unknown): Promise<Reply> =>
  harness.call(method, `/admin/v1/stores/${merchant.storeId}${path}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
  });

async function publish(code: string, entitlements: Entitlements): Promise<PlanRecord> {
  const published = await harness.api.get(PlanCatalog, { strict: false }).publish(
    {
      code: `${code}_${SUFFIX}`,
      name: code,
      priceMonthlyAmount: 100,
      priceAnnualAmount: 1_000,
      currencyCode: 'IRR',
      entitlements,
      visibility: 'hidden',
    },
    { staffId: null, operator: 'test' },
  );
  if (!published.ok) throw new Error(published.error.message);
  return published.value;
}

/** Changes the plan of every store of the merchant, as billing will. */
async function moveTo(plan: PlanRecord): Promise<void> {
  await system.query(
    `update platform.subscriptions set plan_id = $1
      where store_id in (select id from platform.stores where organization_id =
        (select organization_id from platform.stores where id = $2))`,
    [plan.id, merchant.storeUuid],
  );
  await harness.api.get(EntitlementsService, { strict: false }).invalidate();
}

async function levels(): Promise<Record<string, string>> {
  const { status, body } = await call('GET', '/usage');
  expect(status).toBe(200);
  const meters = body.meters as { entitlement: string; level: string }[];
  return Object.fromEntries(meters.map(({ entitlement, level }) => [entitlement, level]));
}

let marketer: string;
let themeId: string;

/** One more of everything a plan limits; each call adds something new. */
const ADDITIONS: Readonly<Record<string, (label: string) => Promise<Reply>>> = {
  'products.max': (label) => call('POST', '/products', { title: `Lamp ${label}` }),
  'storage.max_bytes': (label) =>
    call('POST', '/media/uploads', {
      filename: `${label}.png`,
      contentType: 'image/png',
      byteSize: 1_000,
    }),
  'staff.max': (label) =>
    call('POST', '/invitations', { email: `${label}-${SUFFIX}@example.com`, roleId: marketer }),
  'themes.max_instances': () => call('POST', '/themes', { themeId }),
  'stores.max': (label) =>
    harness.call('POST', `/admin/v1/organizations/${merchant.organizationId}/stores`, {
      cookie: merchant.cookie,
      body: {
        name: label,
        handle: `${label}-${SUFFIX}`,
        countryCode: 'DE',
        currencyCode: 'EUR',
        timezone: 'Europe/Berlin',
        defaultLocale: 'de',
      },
    }),
  'domains.custom': (label) =>
    call('POST', '/domains', { hostname: `www.${label}-${SUFFIX}.localhost` }),
  'discounts.automatic': (label) =>
    call('POST', '/discounts', {
      code: '',
      title: `Ten off ${label}`,
      value: { kind: 'percentage', percentageBps: 1_000 },
    }),
};

const REPORT = '/analytics/reports/customers?from=2026-12-01&to=2026-12-02';

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('matrix');
  large = await publish('large', LARGE);
  small = await publish('small', SMALL);
  await moveTo(large);
  const roles = await call('GET', '/roles');
  marketer = (roles.body.data as { id: string; key: string }[]).find(
    ({ key }) => key === 'marketer',
  )!.id;
  const catalog = await call('GET', '/themes/catalog');
  themeId = (catalog.body.data as { id: string }[])[0]!.id;
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

/** What the store has, as the admin lists it. */
async function inventoryOf(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const path of [
    '/products',
    '/media',
    '/members',
    '/invitations',
    '/themes',
    '/domains',
    '/discounts',
  ]) {
    const { status, body } = await call('GET', path);
    expect(status, path).toBe(200);
    counts[path] = (body.data as unknown[]).length;
  }
  return counts;
}

describe('moving between plans (P7-WP1 Verify)', () => {
  it('meters every limit a plan has', () => {
    expect(Object.keys(ADDITIONS)).toEqual(expect.arrayContaining([...METERED_LIMITS]));
  });

  it('refuses more after a downgrade, deletes nothing, and allows it again after an upgrade', async () => {
    for (const label of ['first', 'second']) {
      for (const [entitlement, add] of Object.entries(ADDITIONS)) {
        const added = await add(label);
        expect(added.status, `${entitlement}: ${added.text}`).toBe(201);
      }
    }
    const before = await inventoryOf();
    expect((await call('GET', REPORT)).status).toBe(200);

    await moveTo(small);
    expect(await levels()).toEqual(
      Object.fromEntries(METERED_LIMITS.map((entitlement) => [entitlement, 'over'])),
    );
    for (const [entitlement, add] of Object.entries(ADDITIONS)) {
      expect(await add('refused'), entitlement).toMatchObject({
        status: 403,
        body: { code: 'plan_limit_exceeded', meta: { entitlement } },
      });
    }
    expect(await call('GET', REPORT)).toMatchObject({
      status: 403,
      body: { meta: { entitlement: 'analytics.reports' } },
    });
    expect(await inventoryOf()).toEqual(before);

    // What is there still works: a product over the limit is edited as before.
    const product = ((await call('GET', '/products')).body.data as { id: string }[])[0]!;
    const { body: current } = await call('GET', `/products/${product.id}`);
    const edited = await harness.call(
      'PATCH',
      `/admin/v1/stores/${merchant.storeId}/products/${product.id}`,
      {
        cookie: merchant.cookie,
        body: { title: 'Renamed' },
        headers: { 'if-match': `"${String(current.version)}"` },
      },
    );
    expect(edited.status, edited.text).toBe(200);

    await moveTo(large);
    for (const [entitlement, add] of Object.entries(ADDITIONS)) {
      const added = await add('third');
      expect(added.status, `${entitlement}: ${added.text}`).toBe(201);
    }
    expect((await call('GET', REPORT)).status).toBe(200);
  });

  it('keeps a store on its version when the plan gets a new one', async () => {
    const next = await harness.api
      .get(PlanCatalog, { strict: false })
      .publish(
        { ...large, entitlements: { ...LARGE, 'products.max': 0 } },
        { staffId: null, operator: 'test' },
      );

    expect(next).toMatchObject({ ok: true, value: { version: 2, visibility: 'hidden' } });
    const usage = await call('GET', '/usage');
    expect(usage.body.meters).toContainEqual(
      expect.objectContaining({ entitlement: 'products.max', limit: 10 }),
    );
    const { rows } = await system.query(
      "select actor_type, summary from platform.audit_logs where action = 'plan.published' and resource_id = $1",
      [large.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('never lets the runtime role change what a version costs or allows', async () => {
    const runtime = new pg.Pool({ connectionString: services.database.runtime });
    await expect(
      runtime.query('update platform.plans set price_monthly_amount = 0 where id = $1', [large.id]),
    ).rejects.toThrow('permission denied');
    await expect(
      runtime.query('delete from platform.plans where id = $1', [large.id]),
    ).rejects.toThrow('permission denied');
    await runtime.end();
  });
});
