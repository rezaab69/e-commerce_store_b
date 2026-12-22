// The customers tables' rules (data model §5): a store's rows are found and referenced by store
// first, an email is unique within its store only, and no secret is kept. The integration tests
// prove the SQL; this proves the schema the queries are built from.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  CUSTOMER_STATES,
  customerAddresses,
  customerAuthCodes,
  customers,
  customerSessions,
} from './index.ts';

const TENANT_TABLES: readonly PgTable[] = [
  customers,
  customerAddresses,
  customerAuthCodes,
  customerSessions,
];

describe('the customers tables', () => {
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
      for (const { columns } of config.uniqueConstraints) {
        expect(columns[0]?.name).toBe('storeId');
      }
      for (const foreignKey of config.foreignKeys) {
        const { columns, foreignColumns } = foreignKey.reference();
        expect(columns[0]?.name).toBe('storeId');
        expect(foreignColumns[0]?.name).toBe('storeId');
        expect(foreignKey.onDelete).toBe('cascade');
      }
    },
  );

  it('make an email one customer of its store, and keep only hashes of secrets', () => {
    expect(
      getTableConfig(customers).uniqueConstraints.map(({ columns }) =>
        columns.map(({ name }) => name),
      ),
    ).toContainEqual(['storeId', 'email']);
    expect(CUSTOMER_STATES).toEqual(['guest', 'registered', 'disabled', 'erased']);
    const secrets = [customerAuthCodes, customerSessions].flatMap((table) =>
      getTableConfig(table)
        .columns.map(({ name }) => name)
        .filter((name) => /code|token/i.test(name)),
    );
    expect(secrets).toEqual(['codeHash', 'tokenHash']);
  });
});
