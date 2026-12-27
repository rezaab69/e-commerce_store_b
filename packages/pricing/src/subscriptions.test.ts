import { money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { wholeUnitsOf } from './money.ts';
import { parseTaxRate } from './rates.ts';
import { invoiceAmounts, newPeriodCharge, unusedPart, upgradeCharge } from './subscriptions.ts';

const JANUARY = {
  start: new Date('2027-01-01T00:00:00.000Z'),
  end: new Date('2027-01-31T00:00:00.000Z'),
};
const on = (day: string) => new Date(`2027-01-${day}T00:00:00.000Z`);
/** Whole rials, as prices are. */
const rials = (amount: number) => money(amount * 100, 'IRR');

function rate(decimal: string) {
  const parsed = parseTaxRate(decimal);
  if (!parsed.ok) throw new Error('not a rate');
  return parsed.value;
}

describe('a dearer plan within the period', () => {
  it('costs the difference for the days that are left', () => {
    // 20 of 30 days are left of 12,900,000 − 4,900,000 = 8,000,000.
    expect(upgradeCharge(rials(4_900_000), rials(12_900_000), JANUARY, on('11'))).toEqual(
      rials(5_333_333),
    );
    expect(upgradeCharge(rials(4_900_000), rials(12_900_000), JANUARY, on('01'))).toEqual(
      rials(8_000_000),
    );
    expect(upgradeCharge(money(1900, 'USD'), money(7900, 'USD'), JANUARY, on('16'))).toEqual(
      money(3000, 'USD'),
    );
  });

  it('costs nothing once the period is over, or when it is not dearer', () => {
    const late = new Date('2027-02-05T00:00:00.000Z');
    expect(upgradeCharge(rials(1), rials(5), JANUARY, late)).toEqual(rials(0));
    expect(upgradeCharge(rials(5), rials(1), JANUARY, on('11'))).toEqual(rials(0));
  });
});

describe('another interval', () => {
  it('starts a new period, less what is left of the one that was paid', () => {
    expect(newPeriodCharge(rials(300), rials(3_000), JANUARY, on('11'))).toEqual({
      charge: rials(2_800),
      credit: rials(0),
    });
  });

  it('gives credit for what the new period does not use up', () => {
    expect(newPeriodCharge(rials(3_000), rials(300), JANUARY, on('11'))).toEqual({
      charge: rials(0),
      credit: rials(1_700),
    });
  });
});

describe('an invoice', () => {
  it('adds the tax, then uses the credit', () => {
    expect(invoiceAmounts(rials(4_900_000), rate('0.10'), rials(1_000_000))).toEqual({
      subtotal: rials(4_900_000),
      tax: rials(490_000),
      total: rials(5_390_000),
      credit: rials(1_000_000),
      due: rials(4_390_000),
    });
    expect(invoiceAmounts(rials(100), null, rials(500))).toMatchObject({
      tax: rials(0),
      credit: rials(100),
      due: rials(0),
    });
  });

  it('refuses amounts it cannot mean', () => {
    expect(() => invoiceAmounts(rials(-1), null, rials(0))).toThrow(RangeError);
    expect(() => invoiceAmounts(rials(1), null, money(1, 'USD'))).toThrow(RangeError);
    expect(() =>
      unusedPart(rials(1), { start: JANUARY.end, end: JANUARY.start }, on('01')),
    ).toThrow(RangeError);
  });
});

describe('whatever the prices and the moment', () => {
  const price = fc.integer({ min: 0, max: 1_000_000_000 }).map(rials);
  const moment = fc
    .integer({ min: -40, max: 80 })
    .map((days) => new Date(JANUARY.start.getTime() + days * 86_399_999));

  it('charges whole rials, never more than the difference, and never owes less than nothing', () => {
    fc.assert(
      fc.property(price, price, moment, (current, next, now) => {
        const upgrade = upgradeCharge(current, next, JANUARY, now);
        expect(wholeUnitsOf(upgrade)).not.toBeNull();
        expect(upgrade.amount).toBeGreaterThanOrEqual(0);
        expect(upgrade.amount).toBeLessThanOrEqual(Math.max(0, next.amount - current.amount));
        const unused = unusedPart(current, JANUARY, now);
        expect(unused.amount).toBeLessThanOrEqual(current.amount);
        const changed = newPeriodCharge(current, next, JANUARY, now);
        expect(changed.charge.amount - changed.credit.amount).toBe(next.amount - unused.amount);
        expect(Math.min(changed.charge.amount, changed.credit.amount)).toBe(0);
      }),
    );
  });

  it('adds up, and leaves something a bank page can take', () => {
    const millionths = fc.integer({ min: 0, max: 300_000 });
    fc.assert(
      fc.property(price, millionths, fc.nat(1_000_000_000), (subtotal, tax, balance) => {
        const amounts = invoiceAmounts(
          subtotal,
          rate((tax / 1_000_000).toFixed(6)),
          money(balance, 'IRR'),
        );
        expect(amounts.subtotal.amount + amounts.tax.amount).toBe(amounts.total.amount);
        expect(amounts.due.amount + amounts.credit.amount).toBe(amounts.total.amount);
        expect(amounts.credit.amount).toBeLessThanOrEqual(balance);
        expect(wholeUnitsOf(amounts.due)).not.toBeNull();
      }),
    );
  });
});
