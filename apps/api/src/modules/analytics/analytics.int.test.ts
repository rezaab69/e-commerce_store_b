// Analytics end to end (P6-WP4 Verify): HTTP into the API and the worker, with PostgreSQL and Valkey
// in containers. What visitors do becomes the funnel; the figures of any period equal those added
// up here from the orders themselves, day by day in the store's time zone; and the dashboard of a
// year of orders stays within its time.
import { randomUUID } from 'node:crypto';

import {
  ANALYTICS_REPORTS,
  CART_TOKEN_HEADER,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import { systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { EntitlementsService } from '../billing/index.ts';
import { CountVisits, dayIn, DAYS_COUNTED } from './application/counting.ts';
import { dayAfter } from './domain/periods.ts';

const { database } = inject('testServices');
const EVENTUALLY = { timeout: 20_000, interval: 100 };
/** Three and a half hours ahead of UTC: days that end in the middle of UTC's. */
const TIME_ZONE = 'Asia/Tehran';
/** P6-WP4 Verify. */
const P95_BUDGET_MS = 500;
const RUNS = 20;
const ORDERS = 20_000;

const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

type Body = Record<string, unknown>;

interface Money {
  readonly amount: number;
}

interface Overview extends Body {
  readonly sales: { readonly current: Money; readonly previous: Money };
  readonly orders: { readonly current: number; readonly previous: number };
  readonly days: readonly {
    readonly date: string;
    readonly sales: Money;
    readonly orders: number;
  }[];
}

let harness: Harness;
let system: Pool;
let store: Merchant;
let seeded: Merchant;
let key: string;
let mug: { readonly id: string; readonly variantId: string };
let cash: string;

async function admin(
  method: string,
  path: string,
  body?: unknown,
  { as = store, version }: { readonly as?: Merchant; readonly version?: unknown } = {},
): Promise<Body> {
  const reply = await harness.call(method, `/admin/v1/stores/${as.storeId}${path}`, {
    cookie: as.cookie,
    headers: {
      'idempotency-key': randomUUID(),
      ...(version === undefined ? {} : { 'if-match': etagOf(Number(version)) }),
    },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

async function shop(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Body> {
  const reply = await harness.call(method, `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: key, ...headers },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

/** A headless storefront calls from its shopper's browser, which names itself. */
const seen = (event: Body, userAgent = PHONE) =>
  shop('POST', '/events', { path: '/', ...event }, { 'user-agent': userAgent });

function count(merchant: Merchant): Promise<void> {
  const context = { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'test' } } as const;
  const visits = harness.worker.get(CountVisits, { strict: false });
  return harness.worker.get(UnitOfWork, { strict: false }).run(context, async () => {
    for (let day = 0; day < DAYS_COUNTED; day += 1) await visits.countDay(day, TIME_ZONE);
  });
}

const today = () => dayIn(TIME_ZONE, systemClock.now());

async function overview(from: string, to: string, as = store): Promise<Overview> {
  return (await admin('GET', `/analytics/overview?from=${from}&to=${to}`, undefined, {
    as,
  })) as Overview;
}

async function inTehran(merchant: Merchant): Promise<void> {
  const { version } = await admin('GET', '/settings/general', undefined, { as: merchant });
  await admin('PATCH', '/settings/general', { timezone: TIME_ZONE }, { as: merchant, version });
}

/**
 * A year of orders, at pseudo-random moments: cancelled and test orders, refunds, discounts, three
 * countries, and customers who come back; each with two lines that add up to it.
 */
async function seedOrders(merchant: Merchant): Promise<void> {
  await system.query(
    `insert into tenant.customers (id, store_id, email, phone, first_name, last_name, state, accepts_email_marketing, note, orders_count, total_spent_amount, version, created_at, updated_at)
     select uuidv7(), $1, 'c' || n || '@example.test', '', '', '', 'guest', false, '', 0, 0, 1, now(), now()
       from generate_series(1, 3000) n`,
    [merchant.storeUuid],
  );
  await system.query(
    `with people as (select id, row_number() over (order by id) as place from tenant.customers where store_id = $1),
     drawn as (
       select n,
              hashint8(n * 7919::bigint)::bigint & 2147483647 as a, hashint8(n * 104729::bigint)::bigint & 2147483647 as b,
              hashint8(n * 1299709::bigint)::bigint & 2147483647 as c
         from generate_series(1, $2::int) n),
     amounts as (
       select *, 1000 + a % 90000 as subtotal, (case when b % 5 = 0 then 500 else 0 end) as discount,
              (case when c % 3 = 0 then 0 else 590 end) as shipping
         from drawn)
     insert into tenant.orders (id, store_id, number, name, cart_id, customer_id, email, phone, currency_code,
       subtotal_amount, discount_total_amount, shipping_total_amount, tax_total_amount, total_amount, refunded_amount,
       taxes_included, financial_status, fulfillment_status, status, shipping_address, note, attributes, channel,
       is_test, locale, calculation_version, payment_instructions, status_token_hash, placed_at, version, updated_at)
     select uuidv7(), $1, n, '#' || n, gen_random_uuid(), p.id, 'seed@example.test', '', 'USD',
            subtotal, discount, shipping, 0, subtotal - discount + shipping,
            case when a % 17 = 0 then (subtotal - discount) / 2 else 0 end,
            true, 'paid', 'fulfilled', case when b % 23 = 0 then 'cancelled' else 'open' end,
            jsonb_build_object('countryCode', (array['IR', 'DE', 'US'])[1 + c % 3]), '', '[]',
            'online_store', c % 29 = 0, 'en', 1, '', md5(n::text) || md5(n::text),
            now() - (a % 31536000) * interval '1 second', 1, now()
       from amounts join people p on p.place = 1 + b % 3000`,
    [merchant.storeUuid, ORDERS],
  );
  await system.query(
    `insert into tenant.order_lines (id, store_id, order_id, variant_id, product_id, position, title, variant_title,
       quantity, unit_price_amount, subtotal_amount, discount_amount, tax_amount, total_amount, is_taxable,
       requires_shipping, properties, fulfilled_quantity, refunded_quantity)
     select uuidv7(), store_id, o.id, md5('v' || (number + part) % 400)::uuid, md5('p' || (number + part) % 200)::uuid, part,
            'Product ' || (number + part) % 200, '', 1 + number % 3, 0, share, 0, 0,
            share - case when part = 0 then discount_total_amount else 0 end, true, true, '[]', 0, 0
       from tenant.orders o cross join generate_series(0, 1) part,
            lateral (select case when part = 0 then subtotal_amount - 400 else 400 end as share) s
      where store_id = $1`,
    [merchant.storeUuid],
  );
  await system.query(
    `insert into tenant.daily_metrics (store_id, date, metric, dimension, value, updated_at)
     select $1, day::date, metric, dimension, 100, now()
       from generate_series(now() - interval '730 days', now(), interval '1 day') day,
            (values ('sessions', ''), ('visitors', ''), ('page_views', ''), ('product_sessions', ''),
                    ('cart_sessions', ''), ('checkout_sessions', ''), ('purchase_sessions', ''),
                    ('source_sessions', 'google'), ('source_sessions', 'direct'), ('source_sessions', 'x')) m(metric, dimension)`,
    [merchant.storeUuid],
  );
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('counted');
  seeded = await harness.merchantWithStore('ledger');
  await inTehran(store);
  await inTehran(seeded);
  await seedOrders(seeded);
  const owner = new Pool({ connectionString: database.migrator });
  await owner.query('analyze tenant.orders, tenant.order_lines, tenant.daily_metrics');
  await owner.end();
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
  const method = await admin('POST', '/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    enabled: true,
  });
  cash = String(method.id);
  const product = await admin('POST', '/products', {
    title: 'Mug',
    status: 'active',
    variants: [{ price: { amount: 1_000 }, inventoryTracked: false }],
  });
  const [variant] = product.variants as { id: string }[];
  mug = { id: String(product.id), variantId: String(variant?.id) };
}, 120_000);

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('visits (P6.4.1, P6.4.2, ANL-003)', () => {
  it('become a funnel that ends with the order, which knows where its shopper came from', async () => {
    const campaign = { source: 'instagram', medium: 'social', campaign: 'yalda' };
    await seen({ type: 'page_view', campaign });
    await seen({ type: 'product_view', path: '/products/mug', productId: mug.id });
    const cart = await shop('POST', '/carts', {
      lines: [{ variantId: mug.variantId, quantity: 1 }],
    });
    const token = { [CART_TOKEN_HEADER]: String(cart.token) };
    const path = `/carts/${String(cart.id)}`;
    await seen({ type: 'add_to_cart', path: '/cart', cartId: cart.id });
    await seen({ type: 'checkout_started', path: '/checkout', cartId: cart.id });
    // Another visitor, who only looks; a crawler; and one who was never counted before.
    await seen({ type: 'page_view', referrer: 'https://www.google.com/' }, `${PHONE} Other`);
    await seen({ type: 'page_view' }, 'Mozilla/5.0 (compatible; Googlebot/2.1)');
    await seen({ type: 'add_to_cart', cartId: cart.id }, `${PHONE} Unseen`);

    const shippingAddress = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      address1: 'Hauptstraße 1',
      city: 'Berlin',
      postalCode: '10115',
      countryCode: 'DE',
    };
    await shop('PATCH', path, { email: 'ada@example.com', shippingAddress }, token);
    const { rates } = await shop('GET', `${path}/shipping-rates`, undefined, token);
    const [rate] = rates as { code: string }[];
    await shop('PUT', `${path}/shipping-rate`, { code: rate?.code }, token);
    await shop('POST', `${path}/complete`, { paymentMethodId: cash }, token);

    const day = today();
    await vi.waitFor(async () => {
      await count(store);
      expect(await overview(day, day)).toMatchObject({ funnel: { purchased: 1 } });
    }, EVENTUALLY);
    expect(await overview(day, day)).toMatchObject({
      sales: { current: { amount: 1_490 }, previous: { amount: 0 } },
      orders: { current: 1, previous: 0 },
      averageOrderValue: { current: { amount: 1_490 }, previous: null },
      sessions: { current: 2, previous: 0 },
      conversionBps: { current: 5_000, previous: null },
      funnel: { sessions: 2, viewedProduct: 1, addedToCart: 1, startedCheckout: 1, purchased: 1 },
      topProducts: [{ productId: mug.id, title: 'Mug', quantity: 1, sales: { amount: 1_000 } }],
      topSources: [
        { source: 'google', sessions: 1 },
        { source: 'instagram', sessions: 1 },
      ],
    });
    const { rows } = await admin('GET', `/analytics/reports/sales_by_source?from=${day}&to=${day}`);
    expect(rows).toEqual([['instagram', 'social', 'yalda', 1, 1_490]]);

    // Nothing that is kept tells who it was.
    const kept = await system.query('select * from tenant.analytics_events where store_id = $1', [
      store.storeUuid,
    ]);
    expect(kept.rows).toHaveLength(6);
    expect(JSON.stringify(kept.rows)).not.toMatch(/127\.0\.0\.1|::1|iPhone|ada@/);
  });
});

interface LedgerRow {
  readonly placed_at: Date;
  readonly total: number;
  readonly status: string;
  readonly is_test: boolean;
  readonly country: string;
}

describe('sales (P6.4.5, ANL-001, ANL-002)', () => {
  it('equal the orders themselves, for any period', async () => {
    const { rows } = await system.query<LedgerRow>(
      `select placed_at, (total_amount - refunded_amount)::int as total, status, is_test,
              shipping_address ->> 'countryCode' as country
         from tenant.orders where store_id = $1`,
      [seeded.storeUuid],
    );
    const counted = rows
      .filter(({ status, is_test: isTest }) => status !== 'cancelled' && !isTest)
      .map(({ placed_at: at, ...row }) => ({ ...row, day: dayIn(TIME_ZONE, at) }));
    expect(counted.length).toBeGreaterThan(ORDERS * 0.9);
    const last = today();
    const ledger = (from: string, to: string) => {
      const within = counted.filter(({ day }) => day >= from && day <= to);
      return { orders: within.length, sales: within.reduce((sum, { total }) => sum + total, 0) };
    };

    for (const [back, length] of [
      [0, 1],
      [6, 7],
      [45, 31],
      [200, 90],
      [364, 365],
    ] as const) {
      const from = dayAfter(last, -back);
      const to = dayAfter(from, length - 1);
      const shown = await overview(from, to, seeded);
      expect({ orders: shown.orders.current, sales: shown.sales.current.amount }).toEqual(
        ledger(from, to),
      );
      expect({ orders: shown.orders.previous, sales: shown.sales.previous.amount }).toEqual(
        ledger(dayAfter(from, -length), dayAfter(from, -1)),
      );
      expect(shown.days.map(({ orders, sales }) => ({ orders, sales: sales.amount }))).toEqual(
        shown.days.map(({ date }) => ledger(date, date)),
      );
    }

    const from = dayAfter(last, -300);
    const table = async (report: string) => {
      const answer = await admin(
        'GET',
        `/analytics/reports/${report}?from=${from}&to=${last}`,
        undefined,
        { as: seeded },
      );
      expect(answer.isTruncated).toBe(false);
      return answer.rows as (string | number)[][];
    };
    const whole = ledger(from, last);
    const sum = (list: (string | number)[][], column: number) =>
      list.reduce((total, row) => total + Number(row.at(column)), 0);
    for (const report of [
      'sales_by_day',
      'sales_by_country',
      'sales_by_channel',
      'sales_by_source',
      'customers',
    ]) {
      const list = await table(report);
      expect({ orders: sum(list, -2), sales: sum(list, -1) }, report).toEqual(whole);
    }
    const [country] = await table('sales_by_country');
    const inCountry = counted.filter(
      (row) => row.day >= from && row.day <= last && row.country === country?.[0],
    );
    expect(country?.[1]).toBe(inCountry.length);

    // The lines sold, and what shipping cost, are the orders before their refunds.
    const gross = await system.query<{ goods: number }>(
      `select sum(total_amount - shipping_total_amount)::float8 as goods from tenant.orders
        where store_id = $1 and status <> 'cancelled' and not is_test
          and (placed_at at time zone $2)::date between $3 and $4`,
      [seeded.storeUuid, TIME_ZONE, from, last],
    );
    expect(sum(await table('sales_by_product'), -1)).toBe(gross.rows[0]?.goods);
    expect(sum(await table('sales_by_collection'), -1)).toBe(gross.rows[0]?.goods);
  });

  it('are reported for every report there is, within a period of at most a year', async () => {
    const day = today();
    for (const report of ANALYTICS_REPORTS) {
      const answer = await admin('GET', `/analytics/reports/${report}?from=${day}&to=${day}`);
      const columns = answer.columns as unknown[];
      for (const row of answer.rows as unknown[][]) expect(row).toHaveLength(columns.length);
    }
    const tooLong = await harness.call(
      'GET',
      `/admin/v1/stores/${store.storeId}/analytics/overview?from=2025-01-01&to=2026-02-01`,
      { cookie: store.cookie },
    );
    expect(tooLong).toMatchObject({ status: 422, body: { errors: [{ code: 'invalid_range' }] } });
  });

  it('need a plan with reports, but the dashboard does not', async () => {
    const plain = await harness.merchantWithStore('plain');
    await system.query(
      `insert into platform.entitlement_overrides (store_id, key, value, reason, created_at, updated_at)
       values ($1, 'analytics.reports', 'false', 'test', now(), now())`,
      [plain.storeUuid],
    );
    await harness.api.get(EntitlementsService, { strict: false }).invalidate(plain.storeUuid);
    const day = today();
    await overview(day, day, plain);
    const refused = await harness.call(
      'GET',
      `/admin/v1/stores/${plain.storeId}/analytics/reports/customers?from=${day}&to=${day}`,
      { cookie: plain.cookie },
    );
    expect(refused).toMatchObject({ status: 403, body: { code: 'plan_limit_exceeded' } });
  });

  it('are shown in time for a whole year (P6-WP4 Verify)', async ({ annotate }) => {
    const last = today();
    const from = dayAfter(last, -364);
    const samples: number[] = [];
    for (let run = -2; run < RUNS; run += 1) {
      const started = performance.now();
      await overview(from, last, seeded);
      if (run >= 0) samples.push(performance.now() - started);
    }
    const sorted = samples.toSorted((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Number.NaN;
    await annotate(`overview of a year, ${String(ORDERS)} orders: p95 ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThanOrEqual(P95_BUDGET_MS);
  });
});
