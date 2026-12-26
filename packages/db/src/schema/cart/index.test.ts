// The cart tables' rules (data model §6, §8): every index and reference of a store's tables starts
// with `store_id`, and a cart's lines go with it. The migration lint and the integration tests
// prove the SQL; this proves the schema the queries are built from.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { CART_STATUSES, cartLines, carts } from './index.ts';

const TENANT_TABLES: readonly PgTable[] = [carts, cartLines];

describe('the cart tables', () => {
  it.each(TENANT_TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s indexes and references a store’s rows by store first',
    (_, table) => {
      const config = getTableConfig(table);

      expect(config.schema).toBe('tenant');
      expect(config.indexes.length).toBeGreaterThan(0);
      for (const { config: index } of config.indexes) {
        const [first] = index.columns;
        expect(first && 'name' in first ? first.name : null, index.name).toBe('storeId');
      }
      for (const foreignKey of config.foreignKeys) {
        const { columns, foreignColumns } = foreignKey.reference();
        expect(columns[0]?.name).toBe('storeId');
        expect(foreignColumns[0]?.name).toBe('storeId');
      }
    },
  );

  it('keep only a token’s hash, the declared statuses, and lines of at least one unit', () => {
    expect(
      getTableConfig(carts)
        .checks.map(({ name }) => name)
        .sort(),
    ).toEqual([
      'carts_locked_check',
      'carts_recovery_email_check',
      'carts_recovery_token_hash_check',
      'carts_status_check',
      'carts_token_hash_check',
      'carts_version_check',
    ]);
    expect(CART_STATUSES).toEqual(['active', 'locked', 'completed', 'expired']);
    expect(getTableConfig(cartLines).checks.map(({ name }) => name)).toContain(
      'cart_lines_quantity_check',
    );
  });

  it('delete a cart’s lines with it, and reference no variant, which may go before the line', () => {
    expect(
      getTableConfig(cartLines).foreignKeys.map((key) => [key.getName(), key.onDelete]),
    ).toEqual([['cart_lines_cart_fk', 'cascade']]);
  });
});
