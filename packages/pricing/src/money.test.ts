import { money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  addMoney,
  allocateMoney,
  multiplyMoney,
  negateMoney,
  subtractMoney,
  sumMoney,
  wholeUnitsOf,
} from './money.ts';

describe('addMoney, subtractMoney, sumMoney', () => {
  it('adds and subtracts amounts of one currency', () => {
    expect(addMoney(money(1999, 'USD'), money(1, 'USD'))).toEqual(money(2000, 'USD'));
    expect(subtractMoney(money(500, 'JPY'), money(800, 'JPY'))).toEqual(money(-300, 'JPY'));
  });

  it('turns an amount the other way, and leaves nothing as nothing', () => {
    expect(negateMoney(money(500, 'IRR'))).toEqual(money(-500, 'IRR'));
    expect(Object.is(negateMoney(money(0, 'IRR')).amount, 0)).toBe(true);
  });

  it('sums a list, and gives zero for none', () => {
    const lines = [money(1, 'KWD'), money(20, 'KWD'), money(300, 'KWD')];
    expect(sumMoney('KWD', lines)).toEqual(money(321, 'KWD'));
    expect(sumMoney('EUR', [])).toEqual(money(0, 'EUR'));
  });

  it('refuses to mix currencies', () => {
    expect(() => addMoney(money(1, 'USD'), money(1, 'EUR'))).toThrow('Cannot combine USD and EUR');
    expect(() => sumMoney('USD', [money(1, 'USD'), money(1, 'CAD')])).toThrow(RangeError);
  });

  it('refuses a result past the largest exact integer', () => {
    expect(() => addMoney(money(Number.MAX_SAFE_INTEGER, 'USD'), money(1, 'USD'))).toThrow(
      RangeError,
    );
  });
});

describe('multiplyMoney', () => {
  it('multiplies by a whole factor, such as a quantity', () => {
    expect(multiplyMoney(money(1999, 'USD'), 2)).toEqual(money(3998, 'USD'));
    expect(multiplyMoney(money(1999, 'USD'), 0)).toEqual(money(0, 'USD'));
  });

  it.each([1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('refuses the factor %d', (factor) => {
    expect(() => multiplyMoney(money(1, 'USD'), factor)).toThrow(RangeError);
  });

  it('refuses a product past the largest exact integer', () => {
    expect(() => multiplyMoney(money(2 ** 30, 'USD'), 2 ** 30)).toThrow(RangeError);
  });
});

describe('allocateMoney', () => {
  it('splits by weight, the leftover units to the largest remainders (commerce flows §2.3)', () => {
    // 850 across 3998 and 4500: exact shares 399.906 and 450.094.
    expect(allocateMoney(money(850, 'USD'), [3998, 4500])).toEqual([
      money(400, 'USD'),
      money(450, 'USD'),
    ]);
  });

  it('gives a tie to the earlier weight', () => {
    expect(allocateMoney(money(1, 'USD'), [1, 1])).toEqual([money(1, 'USD'), money(0, 'USD')]);
    expect(allocateMoney(money(2, 'JPY'), [1, 1, 1])).toEqual([
      money(1, 'JPY'),
      money(1, 'JPY'),
      money(0, 'JPY'),
    ]);
  });

  it('gives nothing to a weight of zero', () => {
    expect(allocateMoney(money(7, 'USD'), [0, 3, 0, 4])).toEqual([
      money(0, 'USD'),
      money(3, 'USD'),
      money(0, 'USD'),
      money(4, 'USD'),
    ]);
  });

  it('allocates zero across weights that are all zero', () => {
    expect(allocateMoney(money(0, 'USD'), [0, 0])).toEqual([money(0, 'USD'), money(0, 'USD')]);
  });

  it('refuses what cannot be allocated', () => {
    expect(() => allocateMoney(money(5, 'USD'), [0, 0])).toThrow('no weight');
    expect(() => allocateMoney(money(5, 'USD'), [])).toThrow('no weight');
    expect(() => allocateMoney(money(-5, 'USD'), [1])).toThrow('negative');
    expect(() => allocateMoney(money(5, 'USD'), [1, -1])).toThrow('weight');
    expect(() => allocateMoney(money(5, 'USD'), [0.5])).toThrow('weight');
  });

  it('always sums exactly to the amount, each share within one unit of its exact share', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 12 }),
        (amount, weights) => {
          fc.pre(weights.some((weight) => weight > 0));
          const shares = allocateMoney(money(amount, 'EUR'), weights);
          const total = weights.reduce((sum, weight) => sum + weight, 0);
          expect(shares.reduce((sum, share) => sum + share.amount, 0)).toBe(amount);
          shares.forEach((share, index) => {
            const exact = (amount * (weights[index] ?? 0)) / total;
            expect(share.amount).toBeGreaterThanOrEqual(Math.floor(exact));
            expect(share.amount).toBeLessThanOrEqual(Math.ceil(exact));
          });
        },
      ),
    );
  });
});

describe('wholeUnitsOf', () => {
  it('gives an amount without minor units, by the currency’s own exponent', () => {
    expect(wholeUnitsOf(money(2_500_000, 'IRR'))).toBe(25_000);
    expect(wholeUnitsOf(money(500, 'JPY'))).toBe(500);
    expect(wholeUnitsOf(money(12_000, 'KWD'))).toBe(12);
    expect(wholeUnitsOf(money(0, 'USD'))).toBe(0);
  });

  it('refuses a fraction of a unit rather than rounding it', () => {
    expect(wholeUnitsOf(money(2_500_050, 'IRR'))).toBeNull();
    expect(wholeUnitsOf(money(1, 'USD'))).toBeNull();
    expect(wholeUnitsOf(money(12_001, 'KWD'))).toBeNull();
  });

  it('is exact at the largest amount', () => {
    expect(wholeUnitsOf(money(9_007_199_254_740_900, 'IRR'))).toBe(90_071_992_547_409);
  });
});
