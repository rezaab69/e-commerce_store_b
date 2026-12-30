import { money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { changePrice } from './price-changes.ts';

describe('changing prices (P8.7.5)', () => {
  it.each([
    [1_999, { kind: 'set', amount: 1_500 }, 1_500],
    [1_999, { kind: 'by_amount', amount: -499 }, 1_500],
    [1_999, { kind: 'by_percentage', bps: 1_000 }, 2_199],
    [1_999, { kind: 'by_percentage', bps: -1_000 }, 1_799],
    [5, { kind: 'by_percentage', bps: 1_000 }, 6],
    [1_999, { kind: 'by_percentage', bps: -10_000 }, 0],
  ] as const)('%i with %o is %i', (amount, change, expected) => {
    expect(changePrice(money(amount, 'EUR'), change)).toEqual(money(expected, 'EUR'));
  });

  it('refuses what would fall below zero', () => {
    const price = money(100, 'EUR');
    expect(changePrice(price, { kind: 'by_amount', amount: -101 })).toBeNull();
    expect(changePrice(price, { kind: 'by_percentage', bps: -10_001 })).toBeNull();
    expect(changePrice(price, { kind: 'set', amount: -1 })).toBeNull();
  });

  it('never moves a price the other way, and keeps it when nothing is asked', () => {
    const amounts = fc.integer({ min: 0, max: 1_000_000_000 });
    fc.assert(
      fc.property(amounts, fc.integer({ min: 0, max: 10_000 }), (amount, bps) => {
        const price = money(amount, 'JPY');
        const more = changePrice(price, { kind: 'by_percentage', bps });
        const less = changePrice(price, { kind: 'by_percentage', bps: -bps });
        expect(more?.amount).toBeGreaterThanOrEqual(amount);
        expect(less?.amount).toBeLessThanOrEqual(amount);
        expect(changePrice(price, { kind: 'by_percentage', bps: 0 })).toEqual(price);
      }),
    );
  });
});
