// Fault injection on the way from a payment to its order (P4.12.2; commerce flows §14; NFR-DATA-02):
// a crash at each step, answers that are lost, notifications that repeat, wait and overtake each
// other, and Valkey gone. Whatever happens, one successful payment makes exactly one order, or the
// money goes back. And the race for the last units (P4.12.1, NFR-DATA-03).
import { randomUUID } from 'node:crypto';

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

import { type Harness, startHarness } from '../test/api-harness.ts';
import { type FaultProxy, startFaultProxy } from '../test/fault-proxy.ts';
import { openTestShop, type ShopCart, type ShopPayment, type TestShop } from '../test/test-shop.ts';
import { CartLocks } from './modules/cart/index.ts';
import { CompleteCheckout } from './modules/checkout/application/completing.ts';
import { OrderCustomers } from './modules/customers/index.ts';
import { DiscountRedemptions } from './modules/discounts/index.ts';
import { InventoryReservations } from './modules/inventory/index.ts';
import { PlaceOrder } from './modules/orders/index.ts';
import { PaymentSessions } from './modules/payments/index.ts';
// The bank is of the test alone, and of no module's interface.
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';

const { database, valkeyUrl } = inject('testServices');

let harness: Harness;
let system: Pool;
let shop: TestShop;
let proxy: FaultProxy;

beforeAll(async () => {
  proxy = await startFaultProxy(valkeyUrl);
  harness = await startHarness({ valkeyUrl: proxy.url });
  system = new Pool({ connectionString: database.system });
  shop = await openTestShop(harness, system, 'faults');
});

afterAll(async () => {
  await proxy.restore();
  await system.end();
  await harness.close();
  await proxy.close();
});

beforeEach(() => harness.resetRateLimits());
afterEach(() => {
  vi.restoreAllMocks();
  fakeBank.online = true;
  fakeBank.lostAnswers = 0;
  fakeBank.beforeAnswer = null;
});

const PLACED = {
  cart: 'completed',
  orders: 1,
  placed: 1,
  paid: 1,
  committed: 1,
  reserved: 0,
  ledger: ['authorization success', 'capture success'],
};

/** A payment the shopper has made, and nobody at the platform knows of. */
async function paid(discountCode?: string) {
  const variantId = await shop.variant(5);
  const cart = await shop.readyCart(variantId, discountCode);
  const payment = await shop.payment(cart);
  fakeBank.pay(payment.ref);
  return { variantId, cart, payment, outcome: () => shop.outcome(cart, variantId) };
}

/** The order, once whichever trigger comes first has made it. */
async function completed(cart: ShopCart, payment: ShopPayment): Promise<string> {
  return vi.waitFor(async () => {
    const reply = await shop.complete(cart, payment);
    expect(reply.body, reply.text).toMatchObject({ status: 'completed' });
    return (reply.body.order as { id: string }).id;
  }, 20_000);
}

type Step = readonly [name: string, owner: { readonly prototype: object }, method: string];

/** In the order `CompleteCheckout` takes them; each after its work is done. */
const STEPS: readonly Step[] = [
  ['the provider said that it was paid', PaymentSessions, 'sync'],
  ['the money was taken', PaymentSessions, 'capture'],
  ['the customer was written', OrderCustomers, 'customerOf'],
  ['the stock was committed', InventoryReservations, 'commit'],
  ['the order and its events were written', PlaceOrder, 'place'],
  ['the discount went to the order', DiscountRedemptions, 'assignOrder'],
  ['the payment went to the order', PaymentSessions, 'assignOrder'],
  ['the cart was closed, before the commit', CartLocks, 'complete'],
];

describe('a crash while a payment becomes an order', () => {
  it.each(STEPS)('after %s', async (_name, { prototype }, method) => {
    const code = `CRASH${randomUUID().slice(0, 6).toUpperCase()}`;
    const discount = await shop.admin('POST', '/discounts', {
      code,
      kind: 'percentage',
      value: { kind: 'percentage', percentageBps: 1_000 },
      usageLimit: 1,
    });
    const { cart, payment, outcome } = await paid(code);
    // In the API and in the worker alike, for as long as the fault lasts.
    const original = Reflect.get(prototype, method) as (...args: unknown[]) => Promise<unknown>;
    let crashes = 0;
    const crash = vi
      .spyOn(prototype as Record<string, () => Promise<unknown>>, method)
      .mockImplementation(async function (this: unknown, ...args: unknown[]) {
        await original.apply(this, args);
        crashes += 1;
        throw new Error('The process died here');
      });

    expect((await shop.complete(cart, payment)).status).toBe(500);
    expect(crashes).toBeGreaterThan(0);
    // Nothing is half done: no order, the stock still held for the cart, which is still locked.
    expect(await outcome()).toMatchObject({
      cart: 'locked',
      orders: 0,
      placed: 0,
      paid: 0,
      committed: 0,
      reserved: 1,
    });

    crash.mockRestore();
    const order = await completed(cart, payment);
    expect(await completed(cart, payment)).toBe(order);
    expect(await outcome()).toEqual(PLACED);
    expect(fakeBank.payments.get(payment.ref)?.status).toBe('captured');
    expect(await shop.admin('GET', `/discounts/${String(discount.id)}`)).toMatchObject({
      usedCount: 1,
    });
  });

  it('leaves the payment to others once the time of the dead process is up', async () => {
    const { cart, payment, outcome } = await paid();
    const held = (until: string) =>
      system.query(
        `UPDATE tenant.payment_sessions SET leased_until = now() + $2::interval WHERE id = $1`,
        [payment.id, until],
      );
    await held('1 hour');

    expect((await shop.complete(cart, payment)).body).toMatchObject({ status: 'pending' });
    expect(await outcome()).toMatchObject({ orders: 0, cart: 'locked' });

    await held('-1 second');
    await completed(cart, payment);
    expect(await outcome()).toEqual(PLACED);
  });
});

describe('a provider whose answers are lost', () => {
  it('on starting: the cart opens again, and the next payment counts', async () => {
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    fakeBank.lostAnswers = 1;

    const lost = await shop.startPayment(cart);
    expect(lost.body).toMatchObject({ code: 'provider_unavailable' });
    expect(await shop.outcome(cart, variantId)).toMatchObject({ cart: 'active', reserved: 0 });

    const payment = await shop.payment(cart);
    fakeBank.pay(payment.ref);
    await completed(cart, payment);
    expect(await shop.outcome(cart, variantId)).toEqual(PLACED);
  });

  it.each(['retrieve', 'capture'])('on %s: asked again, the money is taken once', async (call) => {
    const { cart, payment, outcome } = await paid();
    let lost = 0;
    fakeBank.beforeAnswer = (asked) => {
      if (asked !== call || lost > 0) return;
      lost += 1;
      fakeBank.lostAnswers = 1;
    };

    expect((await shop.complete(cart, payment)).body).toMatchObject({
      code: 'provider_unavailable',
    });
    expect(await outcome()).toMatchObject({ orders: 0, cart: 'locked', reserved: 1 });
    await completed(cart, payment);
    expect(await outcome()).toEqual(PLACED);
  });

  it('on giving money back: it goes back once', async () => {
    const { cart, payment, variantId } = await paid();
    await harness.api.get(PaymentSessions, { strict: false }).sync(shop.context, payment.id);
    await harness.api.get(PaymentSessions, { strict: false }).capture(shop.context, payment.id);
    // The cart moved on: this money has no order. The worker may see it at the same time.
    await system.query(
      `UPDATE tenant.carts SET status = 'active', locked_until = NULL, checkout_snapshot = NULL
        WHERE id = (SELECT cart_id FROM tenant.payment_sessions WHERE id = $1)`,
      [payment.id],
    );
    let lost = 0;
    fakeBank.beforeAnswer = (asked) => {
      if (asked !== 'refund' || lost > 0) return;
      lost += 1;
      fakeBank.lostAnswers = 1;
    };
    const completion = harness.api.get(CompleteCheckout, { strict: false });

    await vi.waitFor(async () => {
      expect(await completion.settle(shop.context, payment.id)).toMatchObject({
        ok: true,
        value: { kind: 'failed', reason: 'order_impossible' },
      });
    }, 20_000);
    await completion.settle(shop.context, payment.id);
    expect(fakeBank.payments.get(payment.ref)?.refunds.size).toBe(1);
    const { ledger, orders } = await shop.outcome(cart, variantId);
    expect(orders).toBe(0);
    expect(ledger.filter((entry) => entry === 'refund success')).toHaveLength(1);
  });
});

/** An order as staff see it, and what its timeline says of disputes, newest first. */
async function disputesOf(orderId: string) {
  const view = await shop.admin('GET', `/orders/${orderId}`);
  const { data } = await shop.admin('GET', `/orders/${orderId}/events`);
  const timeline = (data as { type: string }[])
    .map(({ type }) => type)
    .filter((type) => type.startsWith('dispute'));
  return { view, timeline };
}

describe('notifications (testing strategy §5.4)', () => {
  const notice = ({ ref }: ShopPayment, event?: string) =>
    fakeBank.notification(shop.credentials, ref, event);

  it('repeated, at once and later, change nothing after the first', async () => {
    const { cart, payment, outcome } = await paid();
    const same = notice(payment);
    const replies = await Promise.all(Array.from({ length: 8 }, () => shop.notify(same)));
    for (const reply of replies) expect(reply.status).toBeLessThan(300);

    await completed(cart, payment);
    expect((await shop.notify(same)).status).toBeLessThan(300);
    // Another event about the same payment, as providers send for each of its states.
    expect((await shop.notify(notice(payment))).status).toBeLessThan(300);
    await vi.waitFor(async () => {
      const { rows } = await system.query(
        `SELECT DISTINCT status FROM tenant.payment_notifications
          WHERE provider_ref = $1 ORDER BY status`,
        [payment.ref],
      );
      expect(rows.map(({ status }: { status: string }) => status)).toEqual([
        'duplicate',
        'processed',
      ]);
    }, 20_000);
    expect(await outcome()).toEqual(PLACED);
  });

  it('early, before the shopper paid, and late, after another one, lead to one order', async () => {
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    const payment = await shop.payment(cart);
    const created = notice(payment, `created-${payment.ref}`);
    const approved = notice(payment, `approved-${payment.ref}`);
    // The news of the approval overtakes the news of the creation.
    fakeBank.pay(payment.ref);
    await shop.notify(approved);
    await completed(cart, payment);
    await shop.notify(created);

    await vi.waitFor(async () => {
      const { rows } = await system.query(
        `SELECT count(*)::int AS open FROM tenant.payment_notifications
          WHERE provider_ref = $1 AND processed_at IS NULL`,
        [payment.ref],
      );
      expect(rows).toEqual([{ open: 0 }]);
    }, 20_000);
    expect(await shop.outcome(cart, variantId)).toEqual(PLACED);
  });

  it('of a dispute reach the order once, with the risk the bank saw (PAY-010)', async () => {
    const { cart, payment, outcome } = await paid();
    fakeBank.suspect(payment.ref, { level: 'high', reasons: ['card_country'] });
    const order = await completed(cart, payment);
    const seen = async () => (await disputesOf(order)).timeline;
    fakeBank.dispute(payment.ref, { reason: 'not_received' });
    await Promise.all([shop.notify(notice(payment, 'opened')), shop.notify(notice(payment))]);
    await vi.waitFor(async () => {
      expect(await seen()).toEqual(['dispute_opened']);
    }, 20_000);

    fakeBank.dispute(payment.ref, { status: 'won' });
    await shop.notify(notice(payment, 'decided'));
    await vi.waitFor(async () => {
      expect(await seen()).toEqual(['dispute_changed', 'dispute_opened']);
    }, 20_000);
    const { view } = await disputesOf(order);
    expect(view).toMatchObject({
      financialStatus: 'paid',
      risk: { level: 'high', reasons: ['card_country'] },
      disputes: [{ status: 'won', reason: 'not_received', byHand: false }],
    });
    // What the bank decides, staff do not change.
    const [dispute] = view.disputes as { id: string }[];
    await expect(
      shop.admin('PATCH', `/orders/${String(view.id)}/disputes/${dispute?.id ?? ''}`, {
        status: 'lost',
      }),
    ).rejects.toThrow(/provider_dispute/);
    expect(await outcome()).toEqual(PLACED);
  });

  it('of a payment the shopper gave up do not bring it back', async () => {
    const variantId = await shop.variant(5);
    const cart = await shop.readyCart(variantId);
    const first = await shop.payment(cart);
    const line = (await shop.call('GET', `/carts/${cart.id}`, cart)).body.lines as { id: string }[];
    const edited = await shop.call('PATCH', `/carts/${cart.id}/lines/${line[0]?.id ?? ''}`, cart, {
      quantity: 2,
    });
    expect(edited.status, edited.text).toBe(200);
    await shop.notify(notice(first));

    await vi.waitFor(async () => {
      const { rows } = await system.query(
        `SELECT status FROM tenant.payment_notifications WHERE provider_ref = $1`,
        [first.ref],
      );
      expect(rows).toEqual([{ status: 'processed' }]);
    }, 20_000);
    expect(await shop.outcome(cart, variantId)).toMatchObject({
      cart: 'active',
      orders: 0,
      reserved: 0,
      ledger: [],
    });
  });
});

describe('without Valkey (system architecture §15)', () => {
  it.each(['cut', 'freeze'] as const)(
    'a shopper pays and gets the order; what waits for the worker follows (%s)',
    async (fault) => {
      const variantId = await shop.variant(5);
      const warm = await shop.readyCart(variantId);
      await proxy[fault]();
      try {
        const cart = await shop.readyCart(variantId);
        const payment = await shop.payment(cart);
        fakeBank.pay(payment.ref);
        const reply = await shop.complete(cart, payment);
        expect(reply.body, reply.text).toMatchObject({ status: 'completed' });
        expect(await shop.outcome(cart, variantId)).toEqual(PLACED);
        // An order without a provider too.
        expect((await shop.completeWithCash(warm)).body).toMatchObject({ status: 'completed' });
      } finally {
        await proxy.restore();
      }
      // The events were kept, and reach their subscribers now.
      await vi.waitFor(async () => {
        const { rows } = await system.query(
          `SELECT count(*)::int AS waiting FROM platform.outbox_events
            WHERE store_id = $1 AND published_at IS NULL`,
          [shop.store.storeUuid],
        );
        expect(rows).toEqual([{ waiting: 0 }]);
      }, 40_000);
    },
    90_000,
  );
});

describe('the last units (NFR-DATA-03)', () => {
  it('go to as many shoppers as there are units, whichever way they pay', async () => {
    const units = 7;
    const variantId = await shop.variant(units);
    const carts: ShopCart[] = [];
    for (let group = 0; group < 4; group += 1) {
      await harness.resetRateLimits();
      carts.push(
        ...(await Promise.all(Array.from({ length: 10 }, () => shop.readyCart(variantId)))),
      );
    }
    await harness.resetRateLimits();

    const bought = await Promise.all(
      carts.map(async (cart, n) => {
        if (n % 2 === 0) return (await shop.completeWithCash(cart)).status === 200;
        const started = await shop.startPayment(cart);
        if (started.status !== 201) return false;
        const { rows } = await system.query<{ id: string; ref: string }>(
          `SELECT s.id, s.provider_ref AS ref FROM tenant.payment_sessions s
            WHERE s.idempotency_key LIKE 'checkout-%' AND s.redirect_url = $1`,
          [started.body.redirectUrl],
        );
        fakeBank.pay(rows[0]?.ref ?? '');
        const reply = await shop.call('POST', `/carts/${cart.id}/complete`, cart, {
          paymentSessionId: started.body.id,
        });
        return reply.status === 200;
      }),
    );

    expect(bought.filter(Boolean)).toHaveLength(units);
    const { rows } = await system.query(
      `SELECT l.on_hand, l.committed, l.reserved,
              (SELECT count(DISTINCT o.id)::int FROM tenant.order_lines i
                 JOIN tenant.orders o ON o.id = i.order_id
                WHERE i.variant_id = l.variant_id) AS orders
         FROM tenant.inventory_levels l
        WHERE l.variant_id = (SELECT variant_id FROM tenant.cart_lines WHERE cart_id =
              (SELECT cart_id FROM tenant.payment_sessions ORDER BY created_at DESC LIMIT 1) LIMIT 1)`,
    );
    expect(rows).toEqual([{ on_hand: units, committed: units, reserved: 0, orders: units }]);
  }, 90_000);
});
