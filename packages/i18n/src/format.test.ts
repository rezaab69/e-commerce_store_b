import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { createFormatters } from './format.ts';

const NBSP = ' ';

describe('createFormatters().price', () => {
  it('leaves out the fraction of a whole amount alone', () => {
    const en = createFormatters({ locale: 'en', timeZone: 'UTC' });
    expect(en.price(money(4_900, 'USD'))).toBe('$49');
    expect(en.price(money(4_950, 'USD'))).toBe('$49.50');
    expect(en.price(money(490_000_000, 'IRR'))).toBe('IRR\u00a04,900,000');
  });
});

describe('amounts as the admin writes them', () => {
  const inAdmin = (locale: string) =>
    createFormatters({ locale, timeZone: 'UTC', amounts: 'unit-last' });

  it('puts the unit after the number, and leaves out the fraction of a whole amount', () => {
    expect(inAdmin('en').money(money(285_000_000, 'IRR'))).toBe(`2,850,000${NBSP}IRR`);
    expect(inAdmin('en').money(money(4_900, 'USD'))).toBe(`49${NBSP}USD`);
    expect(inAdmin('en').price(money(123_450, 'USD'))).toBe(`1,234.50${NBSP}USD`);
    expect(inAdmin('en').money(money(-500, 'EUR'))).toBe(`-5${NBSP}EUR`);
    expect(inAdmin('fa').money(money(285_000_000, 'IRR'))).toBe(`۲٬۸۵۰٬۰۰۰${NBSP}ریال`);
  });

  it('never shows a part of a rial, and never hides one of another currency', () => {
    expect(inAdmin('en').money(money(484_166_667, 'IRR'))).toBe(`4,841,667${NBSP}IRR`);
    expect(inAdmin('en').money(money(-3, 'IRR'))).toBe(`0${NBSP}IRR`);
    expect(inAdmin('en').money(money(1, 'USD'))).toBe(`0.01${NBSP}USD`);
  });

  it('shortens amounts for an axis', () => {
    expect(inAdmin('en').shortMoney(money(1_500_000_00, 'IRR'))).toBe('1.5M');
    expect(inAdmin('en').shortMoney(money(0, 'IRR'))).toBe('0');
  });
});

describe('createFormatters().money', () => {
  const en = createFormatters({ locale: 'en-US', timeZone: 'UTC' });

  it('formats minor units with the currency exponent', () => {
    expect(en.money(money(123_456, 'USD'))).toBe('$1,234.56');
    expect(en.money(money(5, 'USD'))).toBe('$0.05');
    expect(en.money(money(0, 'USD'))).toBe('$0.00');
    expect(en.money(money(1234, 'JPY'))).toBe('¥1,234');
    expect(en.money(money(1234, 'BHD'))).toContain('1.234');
  });

  it('formats negative amounts', () => {
    expect(en.money(money(-5, 'USD'))).toBe('-$0.05');
    expect(en.money(money(-123_456, 'EUR'))).toBe('-€1,234.56');
  });

  it('is exact for every safe integer, where a floating-point amount would round', () => {
    expect(en.money(money(Number.MAX_SAFE_INTEGER, 'USD'))).toBe('$90,071,992,547,409.91');
    expect(en.money(money(Number.MIN_SAFE_INTEGER, 'USD'))).toBe('-$90,071,992,547,409.91');
  });

  it('follows the locale', () => {
    const de = createFormatters({ locale: 'de-DE', timeZone: 'UTC' });
    expect(de.money(money(123_456, 'EUR'))).toBe(`1.234,56${NBSP}€`);
    const ar = createFormatters({ locale: 'ar-EG', timeZone: 'UTC' });
    expect(ar.money(money(123_456, 'EGP'))).toMatch(/١٬٢٣٤٫٥٦/);
  });

  it('formats several currencies with one formatter set', () => {
    expect(en.money(money(100, 'EUR'))).toBe('€1.00');
    expect(en.money(money(100, 'USD'))).toBe('$1.00');
    expect(en.money(money(250, 'EUR'))).toBe('€2.50');
  });
});

describe('createFormatters().number', () => {
  it('formats in the locale', () => {
    expect(createFormatters({ locale: 'en-US', timeZone: 'UTC' }).number(1234.5)).toBe('1,234.5');
    expect(createFormatters({ locale: 'de-DE', timeZone: 'UTC' }).number(1234.5)).toBe('1.234,5');
    expect(createFormatters({ locale: 'fa-IR', timeZone: 'UTC' }).number(12)).toBe('۱۲');
  });

  it('accepts percent and unit styles', () => {
    const en = createFormatters({ locale: 'en-US', timeZone: 'UTC' });
    expect(en.number(0.25, { style: 'percent' })).toBe('25%');
    expect(en.number(3, { style: 'unit', unit: 'kilogram' })).toBe('3 kg');
  });
});

describe('createFormatters().date and dateTime', () => {
  // 23:30 on 31 January in UTC is already 1 February in Tokyo.
  const instant = new Date('2026-01-31T23:30:00Z');

  it('shows the calendar date in the given time zone, not the machine one', () => {
    expect(createFormatters({ locale: 'en-US', timeZone: 'UTC' }).date(instant)).toBe(
      'Jan 31, 2026',
    );
    expect(createFormatters({ locale: 'en-US', timeZone: 'Asia/Tokyo' }).date(instant)).toBe(
      'Feb 1, 2026',
    );
  });

  it('accepts a style', () => {
    const en = createFormatters({ locale: 'en-US', timeZone: 'UTC' });
    expect(en.date(instant, 'long')).toBe('January 31, 2026');
    expect(en.date(instant, 'short')).toBe('1/31/26');
  });

  it('includes the time in dateTime', () => {
    const tokyo = createFormatters({ locale: 'en-GB', timeZone: 'Asia/Tokyo' });
    expect(tokyo.dateTime(instant)).toMatch(/^1 Feb 2026, 08:30(:00)?$/);
    expect(tokyo.dateTime(instant, 'short')).toMatch(/^01\/02\/2026, 08:30$/);
  });

  it('gives the same result when a format is reused', () => {
    const en = createFormatters({ locale: 'en-US', timeZone: 'UTC' });
    const first = en.dateTime(instant);
    expect(en.dateTime(instant)).toBe(first);
    expect(en.date(new Date('2026-03-01T12:00:00Z'))).toBe('Mar 1, 2026');
    expect(en.date(instant)).toBe('Jan 31, 2026');
  });

  it('exposes its locale and time zone', () => {
    const formatters = createFormatters({ locale: 'en-GB', timeZone: 'Europe/London' });
    expect(formatters.locale).toBe('en-GB');
    expect(formatters.timeZone).toBe('Europe/London');
  });

  it('refuses an unknown time zone', () => {
    expect(() => createFormatters({ locale: 'en', timeZone: 'Mars/Olympus' })).toThrow(RangeError);
  });
});
