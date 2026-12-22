import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { discountRedemptions, discounts, discountTargets } from './index.ts';

const tables = [discounts, discountTargets, discountRedemptions];

function keyTo(table: typeof discountTargets | typeof discountRedemptions) {
  const [key] = getTableConfig(table).foreignKeys.filter(
    ({ reference }) => reference().foreignTable === discounts,
  );
  return key;
}

describe('the discount tables', () => {
  it('are tenant tables', () => {
    expect(tables.map((table) => getTableConfig(table).schema)).toEqual(tables.map(() => 'tenant'));
  });

  it('delete a discount’s targets with it, and refuse to delete one that was used', () => {
    expect(keyTo(discountTargets)?.onDelete).toBe('cascade');
    expect(keyTo(discountRedemptions)?.onDelete).not.toBe('cascade');
    for (const table of [discountTargets, discountRedemptions]) {
      const reference = keyTo(table)?.reference();
      expect(reference?.columns.map(({ name }) => name)).toEqual(['storeId', 'discountId']);
      expect(reference?.foreignColumns.map(({ name }) => name)).toEqual(['storeId', 'id']);
    }
  });

  it('keep a code, and a cart’s use of a discount, once per store', () => {
    const keys = tables.flatMap((table) =>
      getTableConfig(table).uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    );
    expect(keys).toContainEqual(['storeId', 'code']);
    expect(keys).toContainEqual(['storeId', 'discountId', 'cartId']);
  });

  it('refuse a value that does not fit the kind, and impossible conditions', () => {
    const checks = tables.flatMap((table) => getTableConfig(table).checks.map(({ name }) => name));
    expect(checks).toEqual(
      expect.arrayContaining([
        'discounts_value_check',
        'discounts_minimums_check',
        'discounts_limits_check',
        'discounts_used_count_check',
        'discounts_dates_check',
        'discount_redemptions_amount_check',
      ]),
    );
  });
});
