// What holds for every table of a store (data model §1.3, §8), read from the schema itself, so that a
// new table is checked without a test of its own: it is in the tenant schema, belongs to a store,
// and its indexes and its references to other tables of the store start with `store_id`. The
// migration lint and the integration tests prove the SQL; this proves what queries are built from.
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import * as schema from './index.ts';

const TENANT_TABLES = (Object.values(schema) as unknown[])
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableConfig(table))
  .filter(({ schema: name }) => name === 'tenant');

describe('the tables of a store', () => {
  it('are found', () => {
    expect(TENANT_TABLES.length).toBeGreaterThan(60);
  });

  it.each(TENANT_TABLES.map((table) => [table.name, table] as const))(
    '%s belongs to a store, and is read and referenced by it first',
    (_name, table) => {
      const storeId = table.columns.find(({ name }) => name === 'storeId' || name === 'store_id');
      expect(storeId?.notNull).toBe(true);
      for (const { config: index } of table.indexes) {
        const [first] = index.columns;
        expect(first && 'name' in first ? first.name : null, index.name).toBe(storeId?.name);
      }
      for (const key of table.foreignKeys) {
        const { columns, foreignColumns, foreignTable } = key.reference();
        // What belongs to the platform, such as the store itself or a theme, has no store.
        if (getTableConfig(foreignTable).schema !== 'tenant') continue;
        expect(columns[0]?.name, key.getName()).toBe(storeId?.name);
        expect(foreignColumns[0]?.name, key.getName()).toBe(storeId?.name);
      }
    },
  );
});
