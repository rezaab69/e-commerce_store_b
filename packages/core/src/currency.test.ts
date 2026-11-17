import { describe, expect, it } from 'vitest';

import { CURRENCY_CODES, currencyExponent, isCurrencyCode, parseCurrencyCode } from './currency.ts';
import { err, ok } from './result.ts';

describe('the currency table', () => {
  it('holds unique three-letter codes in alphabetical order', () => {
    expect(CURRENCY_CODES.length).toBeGreaterThan(150);
    expect(new Set(CURRENCY_CODES).size).toBe(CURRENCY_CODES.length);
    expect(CURRENCY_CODES.toSorted()).toEqual(CURRENCY_CODES);
    for (const code of CURRENCY_CODES) {
      expect(code).toMatch(/^[A-Z]{3}$/);
    }
  });

  it('lists exactly the ISO 4217 currencies whose minor unit is not two decimal places', () => {
    const exceptions = CURRENCY_CODES.filter((code) => currencyExponent(code) !== 2).map(
      (code) => `${code}:${currencyExponent(code)}`,
    );
    expect(exceptions).toEqual([
      'BHD:3',
      'BIF:0',
      'CLP:0',
      'DJF:0',
      'GNF:0',
      'IQD:3',
      'ISK:0',
      'JOD:3',
      'JPY:0',
      'KMF:0',
      'KRW:0',
      'KWD:3',
      'LYD:3',
      'OMR:3',
      'PYG:0',
      'RWF:0',
      'TND:3',
      'UGX:0',
      'VND:0',
      'VUV:0',
      'XAF:0',
      'XOF:0',
      'XPF:0',
    ]);
  });

  it('excludes withdrawn codes and codes no store can price in', () => {
    const excluded = ['ANG', 'BGN', 'CUC', 'HRK', 'SLL', 'VEF', 'ZWL', 'XAU', 'XDR', 'XTS', 'XXX'];
    for (const code of [...excluded, 'USN', 'CLF', 'UYI', 'CHE', 'XAD']) {
      expect(isCurrencyCode(code)).toBe(false);
    }
  });

  it('includes the codes that replaced withdrawn ones', () => {
    for (const code of ['EUR', 'SLE', 'VED', 'VES', 'XCG', 'ZWG']) {
      expect(isCurrencyCode(code)).toBe(true);
    }
  });
});

describe('isCurrencyCode', () => {
  it('matches exactly and is case-sensitive', () => {
    expect(isCurrencyCode('USD')).toBe(true);
    expect(isCurrencyCode('usd')).toBe(false);
    expect(isCurrencyCode('US')).toBe(false);
    expect(isCurrencyCode('USDT')).toBe(false);
  });

  it('ignores properties every object inherits', () => {
    for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(isCurrencyCode(key)).toBe(false);
    }
  });
});

describe('parseCurrencyCode', () => {
  it('accepts a supported code and reports any other', () => {
    expect(parseCurrencyCode('EUR')).toEqual(ok('EUR'));
    expect(parseCurrencyCode('eur')).toEqual(err('unknown_currency'));
  });
});

describe('currencyExponent', () => {
  it.each([
    ['USD', 2],
    ['EUR', 2],
    ['IRR', 2],
    ['JPY', 0],
    ['KRW', 0],
    ['KWD', 3],
  ] as const)('gives %s %i decimal places', (code, exponent) => {
    expect(currencyExponent(code)).toBe(exponent);
  });
});
