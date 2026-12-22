import { describe, expect, it } from 'vitest';

import { countryOptions } from './countries.ts';

describe('countryOptions', () => {
  it('names countries in the language asked for, and leaves out regions that are none', () => {
    const countries = countryOptions('en');
    expect(countries).toContainEqual({ value: 'DE', label: 'Germany' });
    expect(countries.some(({ value }) => value === 'EU' || value === 'ZZ')).toBe(false);
    // Retired codes would name a country twice: DD (Germany), UK (United Kingdom)…
    expect(new Set(countries.map(({ label }) => label)).size).toBe(countries.length);
    expect(countries.some(({ value }) => value === 'DD' || value === 'UK')).toBe(false);
    expect(countryOptions('de')).toContainEqual({ value: 'DE', label: 'Deutschland' });
  });

  it('sorts them as the language does', () => {
    const labels = countryOptions('sv').map(({ label }) => label);
    expect(labels.indexOf('Österrike')).toBeGreaterThan(labels.indexOf('Zimbabwe'));
  });
});
