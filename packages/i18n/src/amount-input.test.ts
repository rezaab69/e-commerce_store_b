import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import {
  amountInputOf,
  decimalInputOf,
  groupAmountInput,
  groupedAmountInputOf,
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

  it('reads Persian digits and the keyboard’s comma, whatever the language of the admin is', () => {
    expect(parseAmountInput('۲۸۵۰۰۰۰', 'IRR', 'en')).toBe(285_000_000);
    expect(parseAmountInput('2,850,000', 'IRR', 'fa')).toBe(285_000_000);
    expect(parseAmountInput('۲،۸۵۰،۰۰۰', 'IRR', 'fa')).toBe(285_000_000);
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

  it('writes them grouped for the admin, without empty decimals, and reads them back (property)', () => {
    expect(groupedAmountInputOf(123_456, 'USD', 'en')).toBe('1,234.56');
    expect(groupedAmountInputOf(123_456, 'EUR', 'de')).toBe('1.234,56');
    expect(groupedAmountInputOf(5, 'USD', 'en')).toBe('0.05');
    expect(groupedAmountInputOf(1200, 'JPY', 'ja')).toBe('1,200');
    expect(groupedAmountInputOf(285_000_000, 'IRR', 'en')).toBe('2,850,000');
    expect(groupedAmountInputOf(285_000_000, 'IRR', 'fa')).toBe('۲٬۸۵۰٬۰۰۰');
    expect(groupedAmountInputOf(2_400, 'EUR', 'en')).toBe('24');
    expect(groupedAmountInputOf(2_450, 'EUR', 'en')).toBe('24.50');
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 999_999_999_999 }),
        fc.constantFrom(
          ['USD', 'en'] as const,
          ['EUR', 'de'] as const,
          ['JPY', 'ja'] as const,
          ['KWD', 'ar'] as const,
          ['EGP', 'ar-EG'] as const,
          ['IRR', 'fa'] as const,
          ['EUR', 'fr'] as const,
        ),
        (amount, [currency, locale]) =>
          parseAmountInput(groupedAmountInputOf(amount, currency, locale), currency, locale) ===
          amount,
      ),
    );
  });
});

describe('an amount field while it is typed in', () => {
  /** Types `keys` at the end of an empty field; `<` deletes the character before the cursor. */
  const typing = (keys: string, locale = 'en') => {
    let text = '';
    for (const key of keys) {
      const next = key === '<' ? text.slice(0, -1) : `${text}${key}`;
      ({ text } = groupAmountInput(text, { text: next, cursor: next.length }, locale));
    }
    return text;
  };

  it('groups the digits as they come and go', () => {
    expect(typing('2850000')).toBe('2,850,000');
    expect(typing('2850000<<')).toBe('28,500');
    expect(typing('1234.5')).toBe('1,234.5');
    expect(typing('2850000', 'fa')).toBe('۲٬۸۵۰٬۰۰۰');
    expect(typing('1234,5', 'de')).toBe('1.234,5');
    expect(typing('007')).toBe('7');
    expect(typing('0.05')).toBe('0.05');
    expect(typing('1<')).toBe('');
  });

  it('takes separators typed by hand, and never reads past one that is misplaced', () => {
    expect(typing('1,234,500')).toBe('1,234,500');
    expect(typing('12,5')).toBe('12,5');
    expect(parseAmountInput(typing('12,5'), 'USD', 'en')).toBeNull();
    expect(typing('12abc')).toBe('12abc');
    expect(typing('1.2.3')).toBe('1.2.3');
    expect(groupAmountInput('', { text: '12,5', cursor: 4 }, 'en').text).toBe('12,5');
    expect(groupAmountInput('1,234', { text: '1,23.4.5', cursor: 8 }, 'en').text).toBe('1,23.4.5');
  });

  it('keeps the cursor after the same digit', () => {
    // 1,234 with a 9 typed after the 1.
    expect(groupAmountInput('1,234', { text: '19,234', cursor: 2 }, 'en')).toEqual({
      text: '19,234',
      cursor: 2,
    });
    expect(groupAmountInput('234,567', { text: '9234,567', cursor: 1 }, 'en')).toEqual({
      text: '9,234,567',
      cursor: 1,
    });
    expect(groupAmountInput('1,234,567', { text: '1,24,567', cursor: 3 }, 'en')).toEqual({
      text: '124,567',
      cursor: 2,
    });
  });

  it('never changes what a well-formed amount is worth (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999_999_999 }),
        fc.constantFrom('en', 'fa', 'de', 'fr'),
        (whole, locale) =>
          parseDecimalInput(typing(String(whole), locale), locale, 0) === String(whole),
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
