// "Buy X, get Y" (DSC-004): golden vectors worked out by hand, and the best choice of units checked
// against trying every one.
import { money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type BuyXGetY, unitsGot } from './buy-x-get-y.ts';
import { calculateTotals, type PricingDiscount, type PricingInput } from './totals.ts';

const usd = (amount: number) => money(amount, 'USD');
const line = (id: string, amount: number, quantity: number) => ({
  id,
  unitPrice: usd(amount),
  quantity,
  taxable: true,
});
const OFFER = {
  id: 'offer',
  code: null,
  title: 'Buy 2, get 1',
  kind: 'buy_x_get_y' as const,
  buy: 'order' as const,
  buyQuantity: 2,
  get: 'order' as const,
  getQuantity: 1,
  maxApplications: null,
  percentageBps: 10_000,
};
const input = (
  lines: PricingInput['lines'],
  discounts: readonly PricingDiscount[],
): PricingInput => ({
  currency: 'USD',
  lines,
  discounts,
  shipping: null,
  tax: { pricesIncludeTax: false, taxShipping: false, rates: [{ name: 'VAT', rate: '0.2' }] },
});
function totalsOf(given: PricingInput) {
  const result = calculateTotals(given);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
const discountsOf = (given: PricingInput) =>
  totalsOf(given).lines.map(({ discount }) => discount.amount);

describe('buy X, get Y in the totals (golden vectors)', () => {
  it('gives the cheapest unit of three free, and taxes what is left', () => {
    const totals = totalsOf(input([line('A', 3_000, 1), line('B', 1_000, 2)], [OFFER]));
    // Three units, one set: the cheapest is one B. Net 3000 + 1000, tax 800.
    expect(totals.lines.map(({ net }) => net.amount)).toEqual([3_000, 1_000]);
    expect(totals.discounts).toEqual([
      {
        id: 'offer',
        code: null,
        title: 'Buy 2, get 1',
        kind: 'buy_x_get_y',
        target: 'line',
        amount: usd(1_000),
      },
    ]);
    expect(totals.total).toEqual(usd(4_800));
  });

  it('applies once per whole set, up to its limit per order', () => {
    const lines = [line('A', 500, 8)];
    // Eight units are two sets of three, with two left over.
    expect(discountsOf(input(lines, [OFFER]))).toEqual([1_000]);
    expect(discountsOf(input(lines, [{ ...OFFER, maxApplications: 1 }]))).toEqual([500]);
    expect(discountsOf(input([line('A', 500, 2)], [OFFER]))).toEqual([0]);
  });

  it('keeps enough of what counts as bought when a line is both', () => {
    const offer = { ...OFFER, buyQuantity: 1, buy: { lineIds: ['A'] } } as const;
    // A counts as bought or as got, and the cheapest is A: with one A, B is got.
    expect(discountsOf(input([line('A', 100, 1), line('B', 900, 3)], [offer]))).toEqual([0, 900]);
    // With three A, two sets fit in A and B: one A bought for each, and got are one A and one B.
    expect(discountsOf(input([line('A', 100, 3), line('B', 900, 1)], [offer]))).toEqual([100, 900]);
  });

  it('takes a percentage of the units got, rounded half up per line', () => {
    const offer = {
      ...OFFER,
      buy: { lineIds: ['A'] },
      get: { lineIds: ['B'] },
      getQuantity: 2,
      percentageBps: 2_500,
    } as const;
    // 25% of 2 × 3.33 = 1.665 → 167; the third B is paid in full.
    expect(discountsOf(input([line('A', 5_000, 2), line('B', 333, 3)], [offer]))).toEqual([0, 167]);
  });

  it('reduces what a discount before it left, in the order given', () => {
    const half: PricingDiscount = {
      id: 'half',
      code: 'HALF',
      title: 'Half',
      kind: 'percentage',
      percentageBps: 5_000,
      target: { lineIds: ['A'] },
    };
    const lines = [line('A', 1_000, 3)];
    // Half of 3000 is 1500, of which one unit of three holds 500.
    expect(totalsOf(input(lines, [half, OFFER])).discountTotal).toEqual(usd(2_000));
    // One unit free, then half of the 2000 left.
    expect(totalsOf(input(lines, [OFFER, half])).discountTotal).toEqual(usd(2_000));
  });

  it('refuses quantities that are no whole set, percentages past all, and unknown lines', () => {
    const lines = [line('A', 100, 3)];
    for (const [change, error] of [
      [{ buyQuantity: 0 }, 'invalid_quantity'],
      [{ getQuantity: 1.5 }, 'invalid_quantity'],
      [{ maxApplications: 0 }, 'invalid_quantity'],
      [{ percentageBps: 10_001 }, 'invalid_percentage'],
      [{ get: { lineIds: ['Z'] } }, 'unknown_line'],
    ] as const) {
      expect(calculateTotals(input(lines, [{ ...OFFER, ...change }]))).toEqual({
        ok: false,
        error,
      });
    }
  });
});

/** Every way to split the units into bought, got and neither, a unit at a time: the reference. */
function bestByTrying(offer: BuyXGetY, lines: readonly ReturnType<typeof line>[]) {
  const units = lines.flatMap(({ id, quantity, unitPrice }) =>
    Array.from({ length: quantity }, () => ({ id, price: unitPrice.amount })),
  );
  const isIn = (pool: BuyXGetY['buy'], id: string) => pool === 'order' || pool.lineIds.includes(id);
  let best = { times: 0, value: 0 };
  const visit = (index: number, bought: number, got: number, value: number): void => {
    const unit = units[index];
    if (unit === undefined) {
      const times = Math.min(
        got / offer.getQuantity,
        offer.maxApplications ?? Number.POSITIVE_INFINITY,
      );
      if (!Number.isInteger(times) || bought < times * offer.buyQuantity) return;
      if (times > best.times || (times === best.times && value < best.value)) {
        best = { times, value };
      }
      return;
    }
    visit(index + 1, bought, got, value);
    if (isIn(offer.buy, unit.id)) visit(index + 1, bought + 1, got, value);
    if (isIn(offer.get, unit.id)) visit(index + 1, bought, got + 1, value + unit.price);
  };
  visit(0, 0, 0, 0);
  return best;
}

describe('which units are got', () => {
  const pool = fc
    .option(fc.subarray(['A', 'B', 'C'], { minLength: 1 }))
    .map((lineIds) => (lineIds === null ? ('order' as const) : { lineIds }));

  it('are as many sets as fit, and the cheapest that allow them', () => {
    fc.assert(
      fc.property(
        fc.record({
          buy: pool,
          get: pool,
          buyQuantity: fc.integer({ min: 1, max: 3 }),
          getQuantity: fc.integer({ min: 1, max: 2 }),
          maxApplications: fc.option(fc.integer({ min: 1, max: 2 })),
        }),
        fc.tuple(
          ...['A', 'B', 'C'].map((id) =>
            fc.record({
              id: fc.constant(id),
              price: fc.integer({ min: 1, max: 9 }),
              quantity: fc.integer({ min: 1, max: 3 }),
            }),
          ),
        ),
        (offer, given) => {
          const lines = given.map(({ id, price, quantity }) => line(id, price, quantity));
          const units = unitsGot(offer, lines);
          const count = [...units.values()].reduce((sum, value) => sum + value, 0);
          const value = lines.reduce(
            (sum, { id, unitPrice }) => sum + (units.get(id) ?? 0) * unitPrice.amount,
            0,
          );
          expect({ times: count / offer.getQuantity, value }).toEqual(bestByTrying(offer, lines));
        },
      ),
      { numRuns: 150 },
    );
  });
});
