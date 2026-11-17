import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CURRENCY_CODES, type CurrencyCode } from './currency.ts';
import { money, moneyEquals, parseMoney, zeroMoney } from './money.ts';
import { err } from './result.ts';

describe('money', () => {
  it('creates an immutable amount of minor units', () => {
    const price = money(1999, 'USD');
    expect(price).toEqual({ amount: 1999, currency: 'USD' });
    expect(Object.isFrozen(price)).toBe(true);
  });

  it('allows negative amounts and normalizes negative zero', () => {
    expect(money(-500, 'EUR').amount).toBe(-500);
    expect(Object.is(money(-0, 'EUR').amount, 0)).toBe(true);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects the amount %d',
    (amount) => {
      expect(() => money(amount, 'USD')).toThrow(RangeError);
    },
  );

  it('rejects a currency that bypassed the type system', () => {
    expect(() => money(100, 'usd' as CurrencyCode)).toThrow(
      'Invalid money (unknown_currency): 100 usd',
    );
  });

  it('serializes to the money shape of the API', () => {
    const json: unknown = JSON.parse(JSON.stringify(money(12_900, 'USD')));
    expect(json).toEqual({ amount: 12_900, currency: 'USD' });
  });
});

describe('parseMoney', () => {
  it('accepts every safe integer amount in every currency', () => {
    fc.assert(
      fc.property(fc.maxSafeInteger(), fc.constantFrom(...CURRENCY_CODES), (amount, currency) => {
        expect(parseMoney(amount, currency)).toEqual({ ok: true, value: { amount, currency } });
      }),
    );
  });

  it.each([['1999'], [19.99], [Number.NaN], [2 ** 53], [null], [undefined]])(
    'reports an invalid amount for %j',
    (amount) => {
      expect(parseMoney(amount, 'USD')).toEqual(err('invalid_amount'));
    },
  );

  it.each([['usd'], ['XXX'], ['USDT'], [840], [null]])(
    'reports an unknown currency for %j',
    (currency) => {
      expect(parseMoney(100, currency)).toEqual(err('unknown_currency'));
    },
  );
});

describe('zeroMoney', () => {
  it('is zero in the given currency', () => {
    expect(zeroMoney('JPY')).toEqual({ amount: 0, currency: 'JPY' });
  });
});

describe('moneyEquals', () => {
  it('compares amount and currency', () => {
    expect(moneyEquals(money(100, 'USD'), money(100, 'USD'))).toBe(true);
    expect(moneyEquals(money(100, 'USD'), money(101, 'USD'))).toBe(false);
    expect(moneyEquals(money(100, 'USD'), money(100, 'CAD'))).toBe(false);
  });
});
