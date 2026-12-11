import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  amountOf,
  booleanOf,
  decimalOf,
  escapeCell,
  unescapeCell,
  wholeNumberOf,
} from './csv-values.ts';

describe('values in CSV files', () => {
  it('reads amounts into minor units, exactly', () => {
    expect(amountOf('12.5', 2)).toBe(1250);
    expect(amountOf(' 19 ', 2)).toBe(1900);
    expect(amountOf('.5', 2)).toBe(50);
    expect(amountOf('0.001', 3)).toBe(1);
    expect(amountOf('1200', 0)).toBe(1200);
    expect(amountOf('9999999999.99', 2)).toBe(999_999_999_999);
    expect(amountOf('0', 2)).toBe(0);
  });

  it('refuses what is not an amount of the currency', () => {
    for (const text of [
      '',
      '.',
      '-1',
      '+1',
      '1,000',
      '1.2.3',
      '1.234',
      '1e3',
      'abc',
      '10000000000',
    ]) {
      expect(amountOf(text, 2), text).toBeNull();
    }
    expect(amountOf('12.5', 0)).toBeNull();
  });

  it('writes minor units as decimals, and reads them back (property)', () => {
    expect(decimalOf(1250, 2)).toBe('12.50');
    expect(decimalOf(5, 2)).toBe('0.05');
    expect(decimalOf(1, 3)).toBe('0.001');
    expect(decimalOf(1200, 0)).toBe('1200');
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 999_999_999_999 }),
        fc.constantFrom(0, 2, 3),
        (amount, exponent) => {
          expect(amountOf(decimalOf(amount, exponent), exponent)).toBe(amount);
        },
      ),
    );
  });

  it('reads yes and no', () => {
    expect(['TRUE', 'yes', '1', ' false ', 'No', '0'].map(booleanOf)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(booleanOf('maybe')).toBeNull();
    expect(booleanOf('')).toBeNull();
  });

  it('reads whole numbers up to a limit', () => {
    expect(wholeNumberOf(' 42 ', 100)).toBe(42);
    expect(wholeNumberOf('100', 100)).toBe(100);
    for (const text of ['101', '-1', '1.5', '', '1e2', '0x10']) {
      expect(wholeNumberOf(text, 100), text).toBeNull();
    }
  });
});

describe('cells that look like formulas (security §6.5)', () => {
  it('escapes each start a spreadsheet would run, and takes the escape back', () => {
    for (const text of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) {
      expect(escapeCell(text)).toBe(`'${text}`);
      expect(unescapeCell(escapeCell(text))).toBe(text);
    }
    expect(escapeCell('plain')).toBe('plain');
    expect(unescapeCell("'plain")).toBe("'plain");
  });

  it('round-trips any text (property)', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(unescapeCell(escapeCell(text))).toBe(text);
      }),
    );
  });
});
