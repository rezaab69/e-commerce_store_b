import { CURRENCY_CODES, currencyExponent } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countriesIn } from './countries.ts';
import { digitsOf, formatMoney } from './money.ts';

const plain = (text: string) => text.replaceAll(/[^\d.-]/g, '');

describe('amounts', () => {
  it('have the decimals of their currency', () => {
    expect(formatMoney({ amount: 4_900, currency: 'EUR' }, 'en')).toBe('€49.00');
    expect(formatMoney({ amount: 4_900, currency: 'JPY' }, 'en')).toBe('¥4,900');
    expect(plain(formatMoney({ amount: 4_900, currency: 'KWD' }, 'en'))).toBe('4.900');
    expect(plain(formatMoney({ amount: 5, currency: 'EUR' }, 'en'))).toBe('0.05');
    const different = CURRENCY_CODES.filter((code) => digitsOf(code) !== currencyExponent(code));
    expect(different).toEqual([]);
    expect(formatMoney({ amount: -150, currency: 'EUR' }, 'en')).toBe('-€1.50');
  });
});

describe('countries', () => {
  it('are those of today, by name in the shopper’s language', () => {
    const german = countriesIn('de');
    const codes = german.map(({ code }) => code);
    expect(german.find(({ code }) => code === 'DE')?.name).toBe('Deutschland');
    for (const wrong of ['EU', 'ZZ', 'SU', 'DD', 'UN']) expect(codes).not.toContain(wrong);
    expect(codes.length).toBeGreaterThan(240);
  });
});
