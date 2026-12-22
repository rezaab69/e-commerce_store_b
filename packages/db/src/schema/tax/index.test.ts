import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { taxRates } from './index.ts';

describe('the tax rates', () => {
  it('are a tenant table', () => {
    expect(getTableConfig(taxRates).schema).toBe('tenant');
  });

  it('have one rate of a name in a place of a store, from 0 to 1', () => {
    const { uniqueConstraints, checks } = getTableConfig(taxRates);
    expect(uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name))).toContainEqual([
      'storeId',
      'countryCode',
      'regionCode',
      'name',
    ]);
    expect(checks.map(({ name }) => name)).toContain('tax_rates_rate_check');
  });
});
