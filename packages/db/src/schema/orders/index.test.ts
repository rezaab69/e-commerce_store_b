// What the orders tables rely on the database for: orders of one store never point at another's,
// and a cart becomes one order (P4-WP7).
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  orderDiscountLines,
  orderEvents,
  orderLines,
  orders,
  orderShippingLines,
  orderTaxLines,
} from './index.ts';

const TABLES = [
  orders,
  orderLines,
  orderShippingLines,
  orderTaxLines,
  orderDiscountLines,
  orderEvents,
];

const uniquesOf = (table: (typeof TABLES)[number]) =>
  getTableConfig(table)
    .uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name))
    .filter((columns) => !columns.includes('id'));

describe('the orders tables', () => {
  it.each(TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s belongs to a store, and so does everything it refers to',
    (_name, table) => {
      const { schema, columns, foreignKeys } = getTableConfig(table);

      expect(schema).toBe('tenant');
      expect(columns.find(({ name }) => name === 'storeId')?.notNull).toBe(true);
      for (const key of foreignKeys) {
        const { columns: from, foreignColumns: to } = key.reference();
        expect(from.map(({ name }) => name)).toContain('storeId');
        expect(to.map(({ name }) => name)).toContain('storeId');
      }
    },
  );

  it('gives a cart one order, and a number to one order', () => {
    expect(uniquesOf(orders)).toEqual(
      expect.arrayContaining([
        ['storeId', 'number'],
        ['storeId', 'cartId'],
        ['storeId', 'statusTokenHash'],
      ]),
    );
  });
});
