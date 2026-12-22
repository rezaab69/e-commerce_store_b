import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { shippingRates, shippingZones } from './index.ts';

describe('the shipping tables', () => {
  it('are tenant tables', () => {
    expect([shippingZones, shippingRates].map((table) => getTableConfig(table).schema)).toEqual([
      'tenant',
      'tenant',
    ]);
  });

  it('delete a zone’s rates with it, within the store', () => {
    const [key] = getTableConfig(shippingRates).foreignKeys.filter(
      ({ reference }) => reference().foreignTable === shippingZones,
    );
    expect(key?.onDelete).toBe('cascade');
    expect(key?.reference().columns.map(({ name }) => name)).toEqual(['storeId', 'zoneId']);
    expect(key?.reference().foreignColumns.map(({ name }) => name)).toEqual(['storeId', 'id']);
  });

  it('refuse a zone without countries, a negative price and an empty range', () => {
    const checks = [shippingZones, shippingRates].flatMap((table) =>
      getTableConfig(table).checks.map(({ name }) => name),
    );
    expect(checks).toEqual(
      expect.arrayContaining([
        'shipping_zones_countries_check',
        'shipping_rates_amount_check',
        'shipping_rates_range_check',
      ]),
    );
  });
});
