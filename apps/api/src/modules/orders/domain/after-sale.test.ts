import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  afterSaleActionsOf,
  fulfillableOf,
  fulfillmentStatusOf,
  type LineUnits,
  refundedUnits,
} from './after-sale.ts';

const line = (change: Partial<LineUnits> = {}): LineUnits => ({
  quantity: 3,
  requiresShipping: true,
  fulfilled: 0,
  refunded: 0,
  removed: 0,
  ...change,
});

describe('what is left to send of an order (P4.9.2; commerce flows §7)', () => {
  it.each<[string, readonly LineUnits[], string]>([
    ['nothing sent', [line()], 'unfulfilled'],
    ['some of a line sent', [line({ fulfilled: 1 })], 'partially_fulfilled'],
    ['one of two lines sent', [line({ fulfilled: 3 }), line()], 'partially_fulfilled'],
    ['everything sent', [line({ fulfilled: 3 })], 'fulfilled'],
    ['the rest refunded', [line({ fulfilled: 2, refunded: 1, removed: 1 })], 'fulfilled'],
    ['all refunded before it was sent', [line({ refunded: 3, removed: 3 })], 'not_required'],
    ['what was sent came back', [line({ fulfilled: 3, refunded: 3 })], 'fulfilled'],
    ['beside a line that needs no shipping', [line({ requiresShipping: false })], 'not_required'],
  ])('%s', (_name, lines, status) => {
    expect(fulfillmentStatusOf(lines)).toBe(status);
  });

  it('refunds what was not sent first, and never more units than there are', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.array(fc.record({ isRefund: fc.boolean(), units: fc.integer({ min: 1, max: 4 }) })),
        (quantity, steps) => {
          let now = line({ quantity });
          for (const { isRefund, units } of steps) {
            if (isRefund) {
              const taken = Math.min(units, now.quantity - now.refunded);
              const { removed, returned } = refundedUnits(now, taken);
              expect(removed + returned).toBe(taken);
              // Only what was sent can come back.
              expect(now.refunded - now.removed + returned).toBeLessThanOrEqual(now.fulfilled);
              now = { ...now, refunded: now.refunded + taken, removed: now.removed + removed };
            } else {
              now = { ...now, fulfilled: now.fulfilled + Math.min(units, fulfillableOf(now)) };
            }
            expect(now.fulfilled + now.removed).toBeLessThanOrEqual(quantity);
            expect(now.removed).toBeLessThanOrEqual(now.refunded);
          }
        },
      ),
    );
  });
});

describe('what staff can do after the sale', () => {
  const PAID = {
    status: 'open',
    financialStatus: 'paid',
    fulfillmentStatus: 'unfulfilled',
  } as const;
  const money = { captured: 1_000, refunded: 0 };

  it('sends and refunds a paid order, one refund at a time', () => {
    const whole = { order: PAID, lines: [line()], refunds: [], paymentAction: null };
    expect(afterSaleActionsOf(whole, money)).toEqual(['cancel', 'archive', 'fulfill', 'refund']);
    expect(afterSaleActionsOf({ ...whole, refunds: [{ status: 'failed' }] }, money)).toContain(
      'refund',
    );
    expect(afterSaleActionsOf({ ...whole, refunds: [{ status: 'pending' }] }, money)).toEqual([
      'cancel',
      'archive',
    ]);
  });

  it('refunds a cancelled order, but sends nothing of it', () => {
    const whole = {
      order: { ...PAID, status: 'cancelled' as const },
      lines: [line()],
      refunds: [],
      paymentAction: null,
    };
    expect(afterSaleActionsOf(whole, money)).toEqual(['refund']);
  });

  it('gives nothing back of an order that cost nothing, was not paid, or is refunded', () => {
    const actions = (financialStatus: 'paid' | 'pending' | 'refunded', captured: number) =>
      afterSaleActionsOf(
        { order: { ...PAID, financialStatus }, lines: [], refunds: [], paymentAction: null },
        { captured, refunded: 0 },
      );
    expect(actions('paid', 0)).not.toContain('refund');
    expect(actions('pending', 0)).not.toContain('refund');
    expect(actions('refunded', 1_000)).not.toContain('refund');
  });
});
