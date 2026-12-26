import { err } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { parseTaxPercent, parseTaxRate, taxRateDecimal } from './rates.ts';
import { roundHalfUp } from './units.ts';

describe('parseTaxRate', () => {
  it.each([
    ['0.2', 200_000],
    ['0.200000', 200_000],
    ['0.08875', 88_750],
    ['0', 0],
    ['1', 1_000_000],
    ['999.999999', 999_999_999],
  ])('reads %s as %d millionths', (decimal, millionths) => {
    const parsed = parseTaxRate(decimal);
    expect(parsed.ok && parsed.value.millionths).toBe(millionths);
  });

  // The database keeps rates as numeric(9,6) (data model §1).
  it.each(['', '-0.1', '.2', '0.2000001', '1000', '1e-1', ' 0.2', '0,2'])(
    'refuses %j',
    (decimal) => {
      expect(parseTaxRate(decimal)).toEqual(err('invalid_rate'));
    },
  );

  it('writes a rate back as the database does, with six decimals', () => {
    const parsed = parseTaxRate('0.08875');
    expect(parsed.ok && taxRateDecimal(parsed.value)).toBe('0.088750');
    const whole = parseTaxRate('12');
    expect(whole.ok && taxRateDecimal(whole.value)).toBe('12.000000');
  });
});

describe('roundHalfUp', () => {
  it.each([
    [7n, 2n, 4n],
    [5n, 2n, 3n],
    [3n, 2n, 2n],
    [1n, 3n, 0n],
    [2n, 3n, 1n],
    [0n, 9n, 0n],
    [10n, 5n, 2n],
  ])('rounds %d / %d to %d', (numerator, denominator, rounded) => {
    expect(roundHalfUp(numerator, denominator)).toBe(rounded);
  });

  it('refuses a negative numerator or a denominator that is not positive', () => {
    expect(() => roundHalfUp(-1n, 2n)).toThrow(RangeError);
    expect(() => roundHalfUp(1n, 0n)).toThrow(RangeError);
  });
});

describe('parseTaxPercent', () => {
  it.each([
    ['10', 100_000],
    ['9.5', 95_000],
    ['0.0001', 1],
    ['100', 1_000_000],
  ])('reads %s', (percent, millionths) => {
    expect(parseTaxPercent(percent)).toEqual({ ok: true, value: { millionths } });
  });

  it.each(['', '-1', '100.1', '101', '1.23456', '10%', '1e1'])('refuses %j', (percent) => {
    expect(parseTaxPercent(percent)).toEqual({ ok: false, error: 'invalid_rate' });
  });
});
