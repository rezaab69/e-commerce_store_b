// What the payments tables rely on the database for: payments of one store never point at another's,
// and no attempt, movement or notification is recorded twice (P4-WP6).
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  paymentNotifications,
  paymentProviderConfigs,
  paymentSessions,
  transactions,
} from './index.ts';

const TABLES = [paymentProviderConfigs, paymentSessions, transactions, paymentNotifications];

/** The columns of the unique constraints beside the primary key, without the store's. */
const uniquesOf = (table: (typeof TABLES)[number]) =>
  getTableConfig(table)
    .uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name))
    .filter((columns) => !columns.includes('id'));

describe('the payments tables', () => {
  it.each(TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s belongs to a store, and so does everything it refers to',
    (_name, table) => {
      const { schema, columns, foreignKeys } = getTableConfig(table);

      expect(schema).toBe('tenant');
      expect(columns.find(({ name }) => name === 'storeId')?.notNull).toBe(true);
      for (const key of foreignKeys) {
        const { columns: from, foreignColumns: to, foreignTable } = key.reference();
        if (getTableConfig(foreignTable).schema !== 'tenant') continue;
        expect(from.map(({ name }) => name)).toContain('storeId');
        expect(to.map(({ name }) => name)).toContain('storeId');
      }
    },
  );

  it('records nothing twice', () => {
    expect(uniquesOf(paymentProviderConfigs)).toContainEqual(['storeId', 'provider', 'mode']);
    expect(uniquesOf(paymentSessions)).toEqual(
      expect.arrayContaining([
        ['storeId', 'provider', 'providerRef'],
        ['storeId', 'idempotencyKey'],
      ]),
    );
    expect(uniquesOf(transactions)).toContainEqual(['storeId', 'provider', 'providerRef', 'kind']);
    expect(uniquesOf(paymentNotifications)).toContainEqual([
      'storeId',
      'providerConfigId',
      'eventId',
    ]);
  });
});
