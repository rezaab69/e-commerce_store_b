import { describe, expect, it } from 'vitest';

import { inLocale, localPath, preferredLocale } from './locales.ts';

describe('the languages of the site', () => {
  it.each([
    ['fa-IR,fa;q=0.9,en;q=0.8', 'fa'],
    ['en-US,en;q=0.9', 'en'],
    ['de, fa;q=0.5, en;q=0.7', 'en'],
    ['de, en;q=0, fa;q=0.1', 'fa'],
    ['ja', 'en'],
    ['', 'en'],
    [null, 'en'],
  ])('answers %s with %s', (header, locale) => {
    expect(preferredLocale(header)).toBe(locale);
  });

  it('has an address for each page in each language', () => {
    expect(localPath('fa', '/')).toBe('/fa');
    expect(localPath('en', '/pricing')).toBe('/en/pricing');
    expect(inLocale('/en/help/payments', 'fa')).toBe('/fa/help/payments');
    expect(inLocale('/en', 'fa')).toBe('/fa');
    expect(inLocale('/pricing', 'fa')).toBe('/fa/pricing');
  });
});
