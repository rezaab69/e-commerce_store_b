import { type AppError, ok, type Result, type Uuid } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { orderTestbed, STAFF } from '../test-support/testbed.ts';
import { MakeRefunds, type RefundRequest } from './refunding.ts';

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;
const TRANSACTION = '0193a9c4-1a2b-7c3d-8e4f-0000000000ee' as Uuid;
const NOTHING: RefundRequest = {
  lines: [],
  shippingAmount: 0,
  amount: 0,
  method: 'manual',
  reason: 'returned',
  note: '',
};

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** A lamp (21.42), a mug (10.71) and shipping (5.95), paid: 38.08 in all. */
async function placed({ paid = true } = {}) {
  const bed = orderTestbed();
  const { id } = await bed.place(bed.draft(), { paid });
  bed.events.length = 0;
  bed.timeline.length = 0;
  const [lamp, mug] = bed.stored[0]?.lines ?? [];
  if (lamp === undefined || mug === undefined) throw new Error('No lines');
  const refund = (request: Partial<RefundRequest>) =>
    bed.refunds.request(id, { ...NOTHING, ...request }, STAFF);
  const now = async () => valueOf(await bed.managed.get(id));
  /** The provider's answer to the refund that is pending. */
  const answer = async (errorCode: string | null = null) => {
    const { refunds } = await now();
    const pending = refunds.find(({ status }) => status === 'pending');
    await bed.refunds.settle(id, pending?.id ?? NOBODY, { transactionId: TRANSACTION, errorCode });
  };
  return { bed, id, lamp, mug, refund, now, answer };
}

describe('previewing a refund (P4.9.3; PAY-004)', () => {
  it('says what units and shipping come to, and what the provider can do', async () => {
    const { bed, id, lamp } = await placed();

    const { breakdown, provider } = valueOf(
      await bed.refunds.preview(id, {
        lines: [{ lineId: lamp.id, quantity: 1 }],
        shippingAmount: 595,
      }),
    );

    expect(breakdown).toMatchObject({
      lines: [{ id: lamp.id, total: { amount: 2_142 } }],
      maximumShipping: { amount: 595 },
      suggested: { amount: 2_737 },
      maximum: { amount: 3_808 },
    });
    expect(provider).toEqual({ refunds: 'any', reason: null });
    expect(await bed.refunds.preview(id, { lines: [], shippingAmount: 596 })).toMatchObject({
      error: { issues: [{ path: 'shippingAmount', code: 'above_maximum' }] },
    });
    expect(
      await bed.refunds.preview(id, {
        lines: [{ lineId: NOBODY, quantity: 1 }],
        shippingAmount: 0,
      }),
    ).toMatchObject({ error: { issues: [{ path: 'lines.0.lineId', code: 'unknown' }] } });
  });

  it('is nothing for an order nobody paid, or that does not exist', async () => {
    const { bed, id } = await placed({ paid: false });
    const nothing = { lines: [], shippingAmount: 0 };
    expect(await bed.refunds.preview(id, nothing)).toMatchObject({ error: { code: 'conflict' } });
    expect(await bed.refunds.preview(NOBODY, nothing)).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('money staff give back themselves', () => {
  it('is recorded at once, with the units and the stock', async () => {
    const { bed, lamp, refund } = await placed();

    const view = valueOf(
      await refund({
        lines: [{ lineId: lamp.id, quantity: 1, restock: true }],
        amount: 2_000,
        note: 'Scratched',
      }),
    );

    expect(view.order).toMatchObject({
      financialStatus: 'partially_refunded',
      fulfillmentStatus: 'unfulfilled',
      refunded: 2_000,
      version: 2,
    });
    expect(view.refunds).toMatchObject([
      { status: 'succeeded', amount: 2_000, lines: [{ amount: 2_142, restock: true }] },
    ]);
    expect(view.transactions.at(-1)).toMatchObject({ kind: 'refund', amount: { amount: 2_000 } });
    // It was never sent: it is not committed any more.
    expect(bed.moved).toEqual([{ variantId: lamp.variantId, quantity: 1, as: 'released' }]);
    expect(bed.timeline).toMatchObject([
      {
        type: 'refunded',
        data: { amount: { amount: 2_000, currency: 'EUR' }, refundMethod: 'manual' },
        message: 'Scratched',
      },
    ]);
    expect(bed.events).toEqual(['refunded']);

    expect(valueOf(await refund({ amount: 1_808 })).order.financialStatus).toBe('refunded');
    expect(await refund({ amount: 1 })).toMatchObject({ error: { code: 'conflict' } });
  });

  it('puts what was sent back on the shelf only when asked to', async () => {
    const { bed, id, lamp, mug, refund } = await placed();
    const tracking = { trackingCompany: '', trackingNumber: '', trackingUrl: '' };
    const lines = [lamp, mug].map(({ id: lineId }) => ({ lineId, quantity: 1 }));
    valueOf(await bed.sending.fulfill(id, { ...tracking, lines }, STAFF));
    bed.moved.length = 0;

    valueOf(
      await refund({ lines: [{ lineId: lamp.id, quantity: 1, restock: true }], amount: 100 }),
    );
    const { order } = valueOf(
      await refund({ lines: [{ lineId: mug.id, quantity: 1, restock: false }], amount: 100 }),
    );

    expect(bed.moved).toEqual([{ variantId: lamp.variantId, quantity: 1, as: 'back' }]);
    expect(order.fulfillmentStatus).toBe('fulfilled');
  });

  it('refuses amounts and units the order does not hold', async () => {
    const { bed, lamp, refund } = await placed();
    const twice = { lineId: lamp.id, quantity: 2, restock: true };
    for (const [request, path] of [
      [{ amount: 0 }, 'amount'],
      [{ amount: 3_809 }, 'amount'],
      [{ amount: 100, shippingAmount: 200 }, 'shippingAmount'],
      [{ amount: 100, lines: [twice] }, 'lines.0.quantity'],
    ] as const) {
      expect(await refund(request)).toMatchObject({ error: { issues: [{ path }] } });
    }
    expect([bed.moved, bed.timeline, bed.events]).toEqual([[], [], []]);
  });

  it('gives back the money of a cancelled order, whose status stays', async () => {
    const { bed, id, refund } = await placed();
    valueOf(await bed.managed.cancel(id, { reason: 'customer', restock: true, note: '' }, STAFF));
    expect(valueOf(await refund({ amount: 3_808 })).order).toMatchObject({
      status: 'cancelled',
      financialStatus: 'refunded',
      fulfillmentStatus: 'unfulfilled',
    });
  });
});

describe('money the provider gives back', () => {
  it('changes the order only once the provider has answered', async () => {
    const { bed, lamp, refund, now, answer } = await placed();

    const asked = valueOf(
      await refund({
        method: 'provider',
        lines: [{ lineId: lamp.id, quantity: 1, restock: false }],
        amount: 2_142,
      }),
    );
    expect(asked.order).toMatchObject({ financialStatus: 'paid', refunded: 0, version: 2 });
    expect(asked.refunds).toMatchObject([{ status: 'pending' }]);
    expect([bed.moved, bed.timeline, bed.events]).toEqual([[], [], ['refund_requested']]);
    expect(await refund({ amount: 1 })).toMatchObject({
      error: { meta: { reason: 'refund_pending' } },
    });

    await answer();
    await answer();

    expect(await now()).toMatchObject({
      order: { financialStatus: 'partially_refunded', refunded: 2_142, version: 3 },
      refunds: [{ status: 'succeeded', transactionId: TRANSACTION }],
    });
    expect(bed.moved).toEqual([{ variantId: lamp.variantId, quantity: 1, as: 'gone' }]);
    // Whoever asked for it did it.
    expect(bed.timeline).toMatchObject([{ type: 'refunded', actor: STAFF }]);
  });

  it('leaves the order as it was when the provider refuses, to try another way', async () => {
    const { bed, refund, now, answer } = await placed();
    valueOf(await refund({ method: 'provider', amount: 500 }));

    await answer('-61');

    expect(await now()).toMatchObject({
      order: { financialStatus: 'paid', refunded: 0 },
      refunds: [{ status: 'failed', errorCode: '-61' }],
    });
    expect(bed.timeline).toMatchObject([
      { type: 'refund_failed', data: { amount: { amount: 500 } } },
    ]);
    expect(valueOf(await refund({ amount: 500 })).order.refunded).toBe(500);
  });

  it('is asked only for what it can do', async () => {
    const { bed, refund } = await placed();
    bed.provider.refunds = 'whole';
    expect(await refund({ method: 'provider', amount: 3_807 })).toMatchObject({
      error: { issues: [{ path: 'amount', code: 'whole_only' }] },
    });
    Object.assign(bed.provider, { refunds: 'none', reason: 'window_closed' });
    expect(await refund({ method: 'provider', amount: 3_808 })).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'window_closed' } },
    });
    expect((await refund({ amount: 3_808 })).ok).toBe(true);
  });

  it('goes to the provider once, from the payment of the order', async () => {
    const { bed, id, refund, now } = await placed();
    valueOf(await refund({ method: 'provider', amount: 500 }));
    const refundId = (await now()).refunds[0]?.id ?? NOBODY;
    const asked: { id: Uuid; amount: unknown }[] = [];
    const makes = new MakeRefunds(
      bed.refunds,
      {
        refund: async (_context, _sessionId, given, order) => {
          expect(await order.isDue()).toBe(true);
          asked.push(given);
          await order.settle({ transactionId: TRANSACTION, errorCode: null });
          expect(await order.isDue()).toBe(false);
          return ok(null);
        },
      },
      { run: (_context, fn) => fn() },
    );
    const context = { storeId: NOBODY, actor: { kind: 'system', task: 'test' } } as const;

    for (let run = 0; run < 2; run += 1) {
      expect((await makes.make(context, { orderId: id, refundId })).ok).toBe(true);
    }

    expect(asked).toEqual([{ id: refundId, amount: { amount: 500, currency: 'EUR' } }]);
    expect((await now()).order.refunded).toBe(500);
  });
});

describe('whatever is asked for, in any order (P4-WP9 Verify)', () => {
  it('refunds never exceed the captured amount, nor the units that were sold', async () => {
    const step = fc.record({
      amount: fc.integer({ min: -10, max: 4_000 }),
      shippingAmount: fc.integer({ min: 0, max: 700 }),
      lamps: fc.integer({ min: 0, max: 2 }),
      mugs: fc.integer({ min: 0, max: 2 }),
      method: fc.constantFrom('provider', 'manual'),
      isRefused: fc.boolean(),
      isSuggested: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
        const { bed, id, lamp, mug, refund, now, answer } = await placed();
        let given = 0;
        for (const { lamps, mugs, method, isRefused, isSuggested, ...amounts } of steps) {
          const lines = [
            { lineId: lamp.id, quantity: lamps, restock: true },
            { lineId: mug.id, quantity: mugs, restock: false },
          ].filter(({ quantity }) => quantity > 0);
          const preview = await bed.refunds.preview(id, { ...amounts, lines });
          const units =
            isSuggested && preview.ok ? preview.value.breakdown.suggested.amount : amounts.amount;
          const asked = await refund({ ...amounts, amount: units, lines, method });
          if (!asked.ok) continue;
          if (method === 'provider') await answer(isRefused ? 'refused' : null);
          if (method === 'manual' || !isRefused) given += units;

          const { order, lines: sold } = await now();
          expect(order.refunded).toBe(given);
          expect(given).toBeLessThanOrEqual(3_808);
          expect(order.financialStatus).toBe(
            given === 0 ? 'paid' : given === 3_808 ? 'refunded' : 'partially_refunded',
          );
          for (const { quantity, refunded } of sold) {
            expect(refunded).toBeLessThanOrEqual(quantity);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
