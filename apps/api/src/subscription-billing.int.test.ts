// Subscription billing end to end (Verify of P7-WP2; journey J9 through the API): a trial becomes a
// paid plan through the bank's page, is upgraded, renewed and canceled, against PostgreSQL, with
// the bank of the tests. What two windows and the worker do at once is applied once.
import { etagOf } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, systemClock } from '@sb/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { PostgresBillingLedger } from './modules/billing/infrastructure/postgres-billing-ledger.ts';
import { SubscriptionBilling } from './modules/billing/application/subscription-billing.ts';
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';

const { database } = inject('testServices');
const system = new pg.Pool({ connectionString: database.system });
const DAY = 24 * 60 * 60 * 1_000;

interface Invoice {
  readonly id: string;
  readonly number: string;
  readonly kind: string;
  readonly status: string;
  readonly due: number;
  readonly periodStart: string;
  readonly periodEnd: string;
}
interface Billing {
  readonly subscription: {
    readonly status: string;
    readonly plan: { readonly id: string; readonly code: string };
    readonly currentPeriodEnd: string | null;
    readonly cancelAtPeriodEnd: boolean;
  };
  readonly plans: readonly { readonly id: string; readonly code: string }[];
  readonly openInvoice: Invoice | null;
}

let harness: Harness;
let plans: ReadonlyMap<string, string>;

const call = (store: Merchant, method: string, path: string, body?: unknown, version?: number) =>
  harness.call(method, `/admin/v1/stores/${store.storeId}/billing${path}`, {
    cookie: store.cookie,
    headers: version === undefined ? {} : { 'if-match': etagOf(version) },
    ...(body === undefined ? {} : { body }),
  });

async function ok(...asked: Parameters<typeof call>): Promise<Billing> {
  const reply = await call(...asked);
  expect(reply.status, reply.text).toBe(200);
  return reply.body as unknown as Billing;
}

const choose = (store: Merchant, code: string, interval = 'month') =>
  ok(store, 'POST', '/plan', { planId: plans.get(code), interval });

/** Opens the bank's page of the open invoice and pays there; the browser has not come back yet. */
async function payAtBank(store: Merchant): Promise<Invoice> {
  const { openInvoice } = await ok(store, 'GET', '');
  if (openInvoice === null) throw new Error('There is nothing to pay');
  const page = await call(store, 'POST', `/invoices/${openInvoice.id}/payment`);
  expect(page.status, page.text).toBe(200);
  const ref = [...fakeBank.payments.values()].at(-1)?.ref ?? '';
  fakeBank.pay(ref);
  return openInvoice;
}

const confirm = (store: Merchant, invoice: Invoice) =>
  call(store, 'POST', `/invoices/${invoice.id}/payment/confirm`);

async function subscribe(store: Merchant, code: string): Promise<Invoice> {
  await choose(store, code);
  const invoice = await payAtBank(store);
  const confirmed = await confirm(store, invoice);
  expect(confirmed.body.outcome).toBe('paid');
  return invoice;
}

/** Moves the subscription's dates back, as if that much time had passed. */
async function pass(store: Merchant, days: number): Promise<void> {
  await system.query(
    `update platform.subscriptions
        set current_period_start = current_period_start - $2::int * interval '1 day',
            current_period_end = current_period_end - $2::int * interval '1 day'
      where store_id = $1`,
    [store.storeUuid, days],
  );
}

const worker = () => harness.api.get(SubscriptionBilling, { strict: false });
const ledger = () => harness.api.get(PostgresBillingLedger, { strict: false });

beforeAll(async () => {
  harness = await startHarness();
  const any = await harness.merchantWithStore('billing-plans');
  const billing = await ok(any, 'GET', '');
  plans = new Map(billing.plans.map(({ code, id }) => [code, id]));
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('from a trial to a paid plan (J9)', () => {
  it('pays on the bank’s page, changes the plan, and keeps the receipt', async () => {
    const store = await harness.merchantWithStore('billing-start');
    const before = await ok(store, 'GET', '');
    expect(before.subscription).toMatchObject({ status: 'trialing', plan: { code: 'growth' } });
    expect([...plans.keys()]).toEqual(['starter', 'growth', 'pro']);

    const chosen = await choose(store, 'pro');
    expect(chosen.subscription.status).toBe('trialing');
    expect(chosen.openInvoice).toMatchObject({ kind: 'start', status: 'open', due: 3_900_000_000 });

    const invoice = await payAtBank(store);
    const confirmed = await confirm(store, invoice);
    expect(confirmed.body).toMatchObject({
      outcome: 'paid',
      billing: { subscription: { status: 'active', plan: { code: 'pro' } }, openInvoice: null },
    });

    // What the plan allows follows at once.
    const usage = await harness.call('GET', `/admin/v1/stores/${store.storeId}/usage`, {
      cookie: store.cookie,
    });
    const { rows } = await system.query<{ limit: number | null }>(
      `select (entitlements ->> 'staff.max')::int as "limit" from platform.plans
        where code = 'pro' and visibility = 'public'`,
    );
    const staff = (usage.body.meters as { entitlement: string; limit: number }[]).find(
      ({ entitlement }) => entitlement === 'staff.max',
    );
    expect(staff?.limit).toBe(rows[0]?.limit);

    const list = await call(store, 'GET', '/invoices');
    expect(list.body.data).toMatchObject([{ id: invoice.id, status: 'paid' }]);
    const file = await call(store, 'GET', `/invoices/${invoice.id}/document?locale=fa`);
    expect(file.body).toMatchObject({ filename: `${invoice.number}.pdf` });
    expect(Buffer.from(String(file.body.content), 'base64').subarray(0, 5).toString()).toBe(
      '%PDF-',
    );

    const { rows: events } = await system.query<{ payload: unknown }>(
      `select payload from platform.outbox_events
        where store_id = $1 and type = 'subscription.changed'`,
      [store.storeUuid],
    );
    expect(events).toEqual([
      { payload: { storeId: store.storeId, plan: 'pro', status: 'active' } },
    ]);
  });

  it('takes the money once, and applies it once, when everybody asks at the same time', async () => {
    const store = await harness.merchantWithStore('billing-race');
    await choose(store, 'growth');
    const invoice = await payAtBank(store);

    const invoiceId = decodeTypeId(ID_PREFIXES.billingInvoice, invoice.id);
    if (!invoiceId.ok) throw new Error('Not an invoice');
    const outcomes = await Promise.all([
      confirm(store, invoice),
      confirm(store, invoice),
      worker().confirm(store.storeUuid, invoiceId.value),
    ]);
    expect(outcomes).toHaveLength(3);
    expect((await confirm(store, invoice)).body.outcome).toBe('paid');

    const { rows } = await system.query(
      `select
         (select count(*)::int from platform.audit_logs
           where store_id = $1 and action = 'billing_invoice.paid') as audited,
         (select count(*)::int from platform.billing_credits c
           join platform.billing_invoices i on i.id = c.invoice_id where i.store_id = $1) as credits,
         (select array_agg(status) from platform.billing_payments where store_id = $1) as payments`,
      [store.storeUuid],
    );
    expect(rows).toEqual([{ audited: 1, credits: 0, payments: ['paid'] }]);
  });

  it('numbers invoices without a gap when many stores choose at once', async () => {
    const stores = [];
    for (const name of ['a', 'b', 'c', 'd']) {
      stores.push(await harness.merchantWithStore(`billing-number-${name}`));
    }
    const views = await Promise.all(stores.map((store) => choose(store, 'starter')));
    const numbers = views
      .map(({ openInvoice }) => Number(openInvoice?.number.split('-').at(-1)))
      .sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(4);
    const { rows } = await system.query<{ missing: number }>(
      `select (max(number) - min(number) + 1 - count(*))::int as missing
         from platform.billing_invoices`,
    );
    expect(rows).toEqual([{ missing: 0 }]);
  });
});

describe('a running subscription', () => {
  it('upgrades for the rest of the period, and downgrades with the next one', async () => {
    const store = await harness.merchantWithStore('billing-change');
    await subscribe(store, 'growth');
    // The paid month starts after the trial of 14 days: 15 of its days are over then.
    await pass(store, 14 + 15);

    const preview = await call(store, 'POST', '/plan/preview', {
      planId: plans.get('pro'),
      interval: 'month',
    });
    expect(preview.body).toMatchObject({ effect: 'on_payment', tax: 0 });
    const due = Number(preview.body.due);
    // About half of the difference of the two plans.
    expect(due).toBeGreaterThan(0.4 * (3_900_000_000 - 1_290_000_000));
    expect(due).toBeLessThan(0.6 * (3_900_000_000 - 1_290_000_000));

    const before = await choose(store, 'pro');
    const invoice = await payAtBank(store);
    const upgraded = (await confirm(store, invoice)).body.billing as Billing;
    expect(upgraded.subscription.plan.code).toBe('pro');
    expect(upgraded.subscription.currentPeriodEnd).toBe(before.subscription.currentPeriodEnd);

    const later = await choose(store, 'starter');
    expect(later).toMatchObject({
      openInvoice: null,
      subscription: { plan: { code: 'pro' }, next: { plan: { code: 'starter' } } },
    });
  });

  it('is renewed by the worker’s round and the merchant’s payment', async () => {
    const store = await harness.merchantWithStore('billing-renew');
    const first = await subscribe(store, 'starter');
    const length = Date.parse(first.periodEnd) - Date.parse(first.periodStart);
    await pass(store, 14 + Math.round(length / DAY) - 5);

    expect(await ledger().subscriptions(systemClock.now(), 1_000)).toContain(store.storeUuid);
    await worker().tick(store.storeUuid);
    await worker().tick(store.storeUuid);
    expect(await ledger().subscriptions(systemClock.now(), 1_000)).not.toContain(store.storeUuid);

    const { openInvoice, subscription } = await ok(store, 'GET', '');
    expect(openInvoice).toMatchObject({
      kind: 'renewal',
      due: 490_000_000,
      periodStart: subscription.currentPeriodEnd,
    });
    const invoice = await payAtBank(store);
    const renewed = (await confirm(store, invoice)).body.billing as Billing;
    expect(renewed.subscription.currentPeriodEnd).toBe(openInvoice?.periodEnd);
  });

  it('ends when it was canceled, and can be started again', async () => {
    const store = await harness.merchantWithStore('billing-cancel');
    await subscribe(store, 'starter');
    expect((await ok(store, 'POST', '/cancel')).subscription.cancelAtPeriodEnd).toBe(true);
    expect((await ok(store, 'POST', '/resume')).subscription.cancelAtPeriodEnd).toBe(false);
    await ok(store, 'POST', '/cancel');
    await pass(store, 60);
    await worker().tick(store.storeUuid);
    expect((await ok(store, 'GET', '')).subscription.status).toBe('canceled');
    expect((await call(store, 'POST', '/resume')).status).toBe(409);

    await subscribe(store, 'growth');
    expect((await ok(store, 'GET', '')).subscription).toMatchObject({
      status: 'active',
      plan: { code: 'growth' },
    });
  });
});

describe('who may, and what is refused', () => {
  it('keeps billing details with a version', async () => {
    const store = await harness.merchantWithStore('billing-details');
    const details = await call(store, 'GET', '/details');
    expect(details.body).toMatchObject({ version: 1, taxId: '' });
    const saved = await call(store, 'PATCH', '/details', { taxId: '4411' }, 1);
    expect(saved.body).toMatchObject({ version: 2, taxId: '4411' });
    expect((await call(store, 'PATCH', '/details', { taxId: '4412' }, 1)).status).toBe(412);
  });

  it('knows no invoice of another store', async () => {
    const [mine, theirs] = [
      await harness.merchantWithStore('billing-mine'),
      await harness.merchantWithStore('billing-theirs'),
    ];
    const { openInvoice } = await choose(theirs, 'starter');
    const id = openInvoice?.id ?? '';
    expect((await call(mine, 'GET', `/invoices/${id}/document`)).status).toBe(404);
    expect((await call(mine, 'POST', `/invoices/${id}/payment`)).status).toBe(404);
    expect((await call(mine, 'POST', `/invoices/${id}/payment/confirm`)).status).toBe(404);
  });

  it('refuses a hidden plan, and says when the bank does not answer', async () => {
    const store = await harness.merchantWithStore('billing-refused');
    const { rows } = await system.query<{ id: string }>(
      `select id from platform.plans where visibility <> 'public' limit 1`,
    );
    expect(rows).toHaveLength(1);
    const refused = await call(store, 'POST', '/plan', {
      planId: plans.get('pro')?.replace(/.{4}$/, '0000'),
      interval: 'month',
    });
    expect(refused.status).toBe(422);

    const { openInvoice } = await choose(store, 'pro');
    fakeBank.online = false;
    try {
      const page = await call(store, 'POST', `/invoices/${openInvoice?.id ?? ''}/payment`);
      expect(page.status).toBe(503);
    } finally {
      fakeBank.online = true;
    }
  });
});
