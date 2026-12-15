import { defineSection, defineTheme } from '@sb/theme-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { themeText } from './theme-text.ts';

const theme = defineTheme({
  name: 'worded',
  version: '1.0.0',
  sections: [defineSection({ type: 'a', name: 'A', Component: () => null })],
  locales: {
    en: {
      cart: { count: '{count, plural, one {# item} other {# items}}', title: 'Cart' },
      stock: { level: '{count, number} in stock', since: 'Since {when, date, long}' },
    },
    de: {
      cart: { count: '{count, plural, one {# Artikel} other {# Artikel}}', title: 'Warenkorb' },
      stock: { level: '{count, number} auf Lager', since: 'Seit {when, date, long}' },
    },
  },
});

const zone = { timeZone: 'Europe/Berlin' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('themeText', () => {
  it('reads the catalog of the store’s language, with ICU arguments', () => {
    expect(themeText(theme, { locale: 'de-AT', ...zone })('cart.title')).toBe('Warenkorb');
    expect(themeText(theme, { locale: 'en-GB', ...zone })('cart.count', { count: 1 })).toBe(
      '1 item',
    );
  });

  // I18N-002: numbers and dates in the store's locale, dates in the store's time zone.
  it('formats numbers for the locale and dates for the locale and time zone', () => {
    const when = Date.parse('2026-12-31T23:30:00Z');
    const german = themeText(theme, { locale: 'de-DE', ...zone });
    expect(german('stock.level', { count: 12_345 })).toBe('12.345 auf Lager');
    expect(german('stock.since', { when })).toBe('Seit 1. Januar 2027');
    const american = themeText(theme, { locale: 'en-US', timeZone: 'America/New_York' });
    expect(american('stock.level', { count: 12_345 })).toBe('12,345 in stock');
    expect(american('stock.since', { when })).toBe('Since December 31, 2026');
  });

  it('falls back to the theme’s default language', () => {
    expect(themeText(theme, { locale: 'fr', ...zone })('cart.title')).toBe('Cart');
  });

  it('pseudo-localizes the default catalog for the pseudo-locales', () => {
    const rtl = themeText(theme, { locale: 'ar-XB', ...zone })('cart.title');
    const long = themeText(theme, { locale: 'en-XA', ...zone })('cart.title');
    expect(rtl).not.toBe('Cart');
    expect(long).not.toBe('Cart');
    expect(long.length).toBeGreaterThan('Cart'.length);
  });

  it('logs a missing key and shows the key', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(themeText(theme, { locale: 'en', ...zone })('cart.nothing')).toBe('cart.nothing');
    expect(String(write.mock.calls[0]?.[0])).toContain('"event":"theme.text_failed"');
  });
});
