import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import {
  amountInputOf,
  decimalInputOf,
  parseAmountInput,
  parseDecimalInput,
} from './amount-input.ts';

describe('amounts typed by merchants (P2.6.2)', () => {
  it('reads decimals in the locale’s way into minor units, exactly', () => {
    expect(parseAmountInput('12.5', 'USD', 'en')).toBe(1250);
    expect(parseAmountInput(' 1,234.56 ', 'USD', 'en')).toBe(123_456);
    expect(parseAmountInput('1.234,56', 'EUR', 'de')).toBe(123_456);
    expect(parseAmountInput('12,5', 'EUR', 'de')).toBe(1250);
    expect(parseAmountInput('١٢٫٥٠', 'EGP', 'ar-EG')).toBe(1250);
    expect(parseAmountInput('1200', 'JPY', 'ja')).toBe(1200);
    expect(parseAmountInput('1 234,5', 'EUR', 'fr')).toBe(123_450);
    expect(parseAmountInput('0.001', 'KWD', 'en')).toBe(1);
    expect(parseAmountInput('19', 'USD', 'en')).toBe(1900);
    expect(parseAmountInput('.5', 'USD', 'en')).toBe(50);
  });

  it('also reads ASCII digits where the locale writes its own', () => {
    expect(parseAmountInput('12٫50', 'EGP', 'ar-EG')).toBe(1250);
    expect(parseAmountInput('1٬234', 'EGP', 'ar-EG')).toBe(123_400);
  });

  it('takes the largest amount the API takes, and nothing above it', () => {
    expect(parseAmountInput('9999999999.99', 'USD', 'en')).toBe(999_999_999_999);
    expect(parseAmountInput('10000000000', 'USD', 'en')).toBeNull();
  });

  it('falls back to a point and a comma where a locale names neither', () => {
    const formatToParts = vi
      .spyOn(Intl.NumberFormat.prototype, 'formatToParts')
      .mockReturnValueOnce([{ type: 'integer', value: '12345' }]);
    try {
      // A locale no other test uses, so its symbols are read under the stub.
      expect(parseAmountInput('1,234.5', 'USD', 'en-IE')).toBe(123_450);
    } finally {
      formatToParts.mockRestore();
    }
  });

  it('refuses what is not an amount of the currency', () => {
    for (const text of ['', ' ', 'abc', '-1', '1.234', '1.2.3', '12,5', '1e3', '9999999999999']) {
      expect(parseAmountInput(text, 'USD', 'en'), text).toBeNull();
    }
    expect(parseAmountInput('12.5', 'JPY', 'ja')).toBeNull();
  });

  it('writes minor units as the locale writes decimals, and reads them back (property)', () => {
    expect(amountInputOf(123_456, 'USD', 'en')).toBe('1234.56');
    expect(amountInputOf(123_456, 'EUR', 'de')).toBe('1234,56');
    expect(amountInputOf(5, 'USD', 'en')).toBe('0.05');
    expect(amountInputOf(1200, 'JPY', 'ja')).toBe('1200');
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 999_999_999_999 }),
        fc.constantFrom(
          ['USD', 'en'] as const,
          ['EUR', 'de'] as const,
          ['JPY', 'ja'] as const,
          ['KWD', 'ar'] as const,
          ['EGP', 'ar-EG'] as const,
        ),
        (amount, [currency, locale]) =>
          parseAmountInput(amountInputOf(amount, currency, locale), currency, locale) === amount,
      ),
    );
  });
});

describe('decimals typed by merchants, such as weights', () => {
  it('reads them as plain decimal strings, with a limit on decimals', () => {
    expect(parseDecimalInput('1,5', 'de', 3)).toBe('1.5');
    expect(parseDecimalInput('1,234.125', 'en', 3)).toBe('1234.125');
    expect(parseDecimalInput('.5', 'en', 3)).toBe('0.5');
    expect(parseDecimalInput('2', 'en', 0)).toBe('2');
    expect(parseDecimalInput('1.2345', 'en', 3)).toBeNull();
    expect(parseDecimalInput('-1', 'en', 3)).toBeNull();
  });

  it('writes them back in the locale’s way', () => {
    expect(decimalInputOf('1234.5', 'de')).toBe('1234,5');
    expect(decimalInputOf('0.125', 'en')).toBe('0.125');
    expect(decimalInputOf('2.20462', 'en', 2)).toBe('2.2');
  });
});
