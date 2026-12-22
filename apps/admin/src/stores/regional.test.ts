import { describe, expect, it } from 'vitest';

import {
  currencyOf,
  currencyOptions,
  languageOptions,
  regionalDefaults,
  suggestHandle,
  timeZoneOptions,
} from './regional.ts';

describe('suggestHandle', () => {
  it.each([
    ['Northwind Lamps', 'northwind-lamps'],
    ['  Café Crème & Co.  ', 'cafe-creme-co'],
    ['123 Stores', 'stores'],
    ['Ünïcödé!!', 'unicode'],
    ['خانه', ''],
    ['a'.repeat(50), 'a'.repeat(40)],
    [`${'a'.repeat(39)} b`, 'a'.repeat(39)],
  ])('suggests a valid handle for %j', (name, handle) => {
    expect(suggestHandle(name)).toBe(handle);
  });
});

describe('regionalDefaults', () => {
  it('suggests the country, currency, time zone and language of the browser', () => {
    expect(regionalDefaults('de-AT', 'Europe/Vienna')).toEqual({
      countryCode: 'AT',
      currencyCode: 'EUR',
      timezone: 'Europe/Vienna',
      defaultLocale: 'de',
    });
    expect(regionalDefaults('en', 'America/New_York')).toMatchObject({
      countryCode: 'US',
      currencyCode: 'USD',
    });
  });

  it('suggests nothing it cannot back', () => {
    expect(regionalDefaults('not a tag!', 'Mars/Olympus')).toEqual({
      countryCode: '',
      currencyCode: '',
      timezone: '',
      defaultLocale: 'en',
    });
    expect(regionalDefaults('sw-KE', 'Africa/Nairobi').defaultLocale).toBe('en');
  });
});

describe('the options', () => {
  it('names currencies with their code, languages, and every time zone', () => {
    expect(currencyOptions('en')).toContainEqual({ value: 'EUR', label: 'Euro (EUR)' });
    expect(languageOptions('en')).toContainEqual({ value: 'fa', label: 'Persian' });
    expect(timeZoneOptions()).toContainEqual({
      value: 'America/New_York',
      label: 'America/New York',
    });
  });

  it('knows the currency of a country where it can', () => {
    expect(currencyOf('FR')).toBe('EUR');
    expect(currencyOf('JP')).toBe('JPY');
    expect(currencyOf('AQ')).toBeUndefined();
  });
});
