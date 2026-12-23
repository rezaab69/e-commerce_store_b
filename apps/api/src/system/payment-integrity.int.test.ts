// Reconciliation against PostgreSQL (P4.12.3): payments the jobs of the checkout lost are found
// across stores and brought to their end, stuck refunds are asked for again, money that arrives
// after the end of its payment goes back, and what a person returned by hand is recorded.
import { createDatabase } from '@sb/db';
import { createSystemDatabase } from '@sb/db/system';
import { encodeTypeId, ID_PREFIXES, systemClock } from '@sb/core';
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

import { type Harness, startHarness } from '../../test/api-harness.ts';
import { testTelemetry } from '../../test/telemetry.ts';
import { openTestShop, type ShopPayment, type TestShop, uuidOf } from '../../test/test-shop.ts';
import { CompleteCheckout } from '../modules/checkout/application/completing.ts';
import { CheckoutSweepProcessor } from '../modules/checkout/index.ts';
import { MakeRefunds } from '../modules/orders/application/refunding.ts';
import { PaymentSessions } from '../modules/payments/index.ts';
import { fakeBank } from '../modules/payments/infrastructure/fake-provider.ts';
import type { JobContext } from '../runtime/queue/worker-host.ts';
import { PaymentIntegrityProcessor } from './payment-integrity.ts';
import { ReturnedPayments } from './returned-payments.ts';
import { StuckPayments } from './stuck-payments.ts';

const { database } = inject('testServices');
const CONTEXT = { jobId: 'test' } as JobContext;

let harness: Harness;
let system: Pool;
let shop: TestShop;
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const runtime = createDatabase({
  url: database.runtime,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const stuck = new StuckPayments(systemDatabase.db, systemClock);

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  // What earlier files of the run left is not what is looked for here.
  await system.query(
    `UPDATE tenant.payment_sessions SET status = 'failed' WHERE status IN ('authorized', 'captured')`,
  );
  shop = await openTestShop(harness, system, 'integrity');
});

afterAll(async () => {
  await Promise.all([system.end(), systemDatabase.close(), runtime.close()]);
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());
afterEach(() => {
  vi.restoreAllMocks();
  fakeBank.online = true;
});

const sessions = () => harness.api.get(PaymentSessions, { strict: false });
const integrity = () => harness.worker.get(PaymentIntegrityProcessor, { strict: false });

/** Money that was taken `minutes` ago, whose settling every trigger lost. */
async function takenAndLost(minutes: number) {
  const lost = vi
    .spyOn(CompleteCheckout.prototype, 'settle')
    .mockResolvedValue({ ok: true, value: { kind: 'pending' } });
  const variantId = await shop.variant(5);
  const cart = await shop.readyCart(variantId);
  const payment = await shop.payment(cart);
  fakeBank.pay(payment.ref);
  await sessions().sync(shop.context, payment.id);
  await sessions().capture(shop.context, payment.id);
  // The worker hears of both, and does nothing.
  await vi.waitFor(() => {
    expect(lost.mock.calls.filter(([, id]) => id === payment.id).length).toBeGreaterThanOrEqual(2);
  }, 20_000);
  lost.mockRestore();
  await system.query(
    `UPDATE tenant.transactions SET processed_at = now() - make_interval(mins => $2)
      WHERE payment_session_id = $1`,
    [payment.id, minutes],
  );
  return { cart, payment, outcome: () => shop.outcome(cart, variantId) };
}

async function gauge(name: string, mode?: string): Promise<unknown> {
  const collected = (await testTelemetry().metrics()).at(-1);
  const points = collected?.scopeMetrics
    .flatMap(({ metrics }) => metrics)
    .find(({ descriptor }) => descriptor.name === name)?.dataPoints;
  return points?.find(({ attributes }) => mode === undefined || attributes.mode === mode)?.value;
}

describe('payments without an order', () => {
  it('are found after five minutes, counted, and settled', async () => {
    const fresh = await takenAndLost(1);
    const old = await takenAndLost(6);

    expect(await stuck.payments(10)).toMatchObject([
      {
        storeId: shop.store.storeUuid,
        sessionId: old.payment.id,
        provider: 'fake',
        mode: 'test',
        status: 'captured',
        amount: expect.any(Number) as number,
        currencyCode: 'EUR',
      },
    ]);
    expect(await gauge('sb.payments.without_order', 'test')).toBe(1);
    expect(await gauge('sb.payments.without_order', 'live')).toBe(0);

    expect(await integrity().process({}, CONTEXT)).toEqual({ payments: 1, refunds: 0 });
    await vi.waitFor(async () => {
      expect(await old.outcome()).toMatchObject({ orders: 1, committed: 1, cart: 'completed' });
    }, 20_000);
    expect(await stuck.payments(10)).toEqual([]);
    expect(await gauge('sb.payments.without_order', 'test')).toBe(0);
    expect(await gauge('sb.checkout.orders')).toBeGreaterThan(0);
    await shop.complete(fresh.cart, fresh.payment);
  });

  it('are recorded as returned by hand, once, with who and why', async () => {
    const { cart, payment, outcome } = await takenAndLost(10);
    const returned = new ReturnedPayments(runtime.db, systemClock);
    const mark = ({ id }: ShopPayment) =>
      returned.markReturned({
        storeId: shop.store.storeUuid,
        sessionId: id,
        reason: 'Paid back by bank transfer',
        operator: 'ops',
      });

    expect(await mark(payment)).toEqual({ ok: true, value: null });
    expect(await mark(payment)).toMatchObject({ error: { code: 'conflict' } });
    expect(await stuck.payments(10)).toEqual([]);
    expect((await outcome()).ledger).toContain('refund success');
    const { rows } = await system.query(
      `SELECT action, summary FROM platform.audit_logs WHERE resource_id = $1`,
      [payment.id],
    );
    expect(rows).toEqual([
      {
        action: 'payment.marked_returned',
        summary: {
          payment: payment.publicId,
          reason: 'Paid back by bank transfer',
          operator: 'ops',
        },
      },
    ]);
    // Nobody makes an order of money that went back; the shopper can pay again.
    await shop.complete(cart, payment);
    expect(await outcome()).toMatchObject({ orders: 0, cart: 'active', reserved: 0 });

    const sold = await takenAndLost(1);
    await shop.complete(sold.cart, sold.payment);
    expect(await mark(sold.payment)).toMatchObject({ error: { code: 'conflict' } });
  });
});

describe('refunds without an answer', () => {
  it('are asked for again after an hour', async () => {
    const lost = vi
      .spyOn(MakeRefunds.prototype, 'make')
      .mockResolvedValue({ ok: true, value: null });
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    const payment = await shop.payment(cart);
    fakeBank.pay(payment.ref);
    const { order } = (await shop.complete(cart, payment)).body as { order: { id: string } };
    const whole = await shop.admin('GET', `/orders/${order.id}`);
    await shop.admin('POST', `/orders/${order.id}/refunds`, {
      lines: [],
      shippingAmount: { amount: 0 },
      amount: { amount: 500 },
      method: 'provider',
      reason: 'other',
      note: '',
    });
    await vi.waitFor(() => {
      expect(lost).toHaveBeenCalled();
    }, 20_000);
    lost.mockRestore();
    const orderId = uuidOf(ID_PREFIXES.order, order.id);
    expect(await stuck.refunds(10)).toEqual([]);
    await system.query(
      `UPDATE tenant.refunds SET created_at = now() - interval '61 minutes' WHERE order_id = $1`,
      [orderId],
    );

    expect(await stuck.refunds(10)).toMatchObject([{ orderId }]);
    expect(await gauge('sb.refunds.stuck')).toBe(1);
    expect(await integrity().process({}, CONTEXT)).toMatchObject({ refunds: 1 });
    await vi.waitFor(async () => {
      expect(await stuck.refunds(10)).toEqual([]);
    }, 20_000);
    expect(fakeBank.payments.get(payment.ref)?.refunds.size).toBe(1);
    expect(whole.id).toBe(encodeTypeId(ID_PREFIXES.order, orderId));
  });
});

describe('money that arrives after its payment ended', () => {
  it('goes back at the hourly round, once', async () => {
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    const payment = await shop.payment(cart);
    await sessions().cancel(shop.context, payment.id);
    // The shopper's page was still open, and the provider took it.
    const atBank = fakeBank.payments.get(payment.ref);
    if (atBank === undefined) throw new Error('Not at the bank');
    atBank.status = 'authorized';

    const sweep = harness.worker.get(CheckoutSweepProcessor, { strict: false });
    const run = () => sweep.process({ storeId: shop.store.storeUuid, data: {} }, CONTEXT);
    expect(await run()).toMatchObject({ returned: 1 });
    expect(atBank.status).toBe('canceled');
    expect(await run()).toMatchObject({ returned: 0 });
    expect(await shop.outcome(cart, variantId)).toMatchObject({
      orders: 0,
      ledger: ['void success'],
    });
  });
});
