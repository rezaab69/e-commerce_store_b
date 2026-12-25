// What the catalog's tables rely on the database for: no row of one store refers to another's, and
// a sample goes with the product or collection it names (P5-WP9).
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  collectionProducts,
  collections,
  productMedia,
  productOptions,
  products,
  productVariants,
  sampleRecords,
} from './index.ts';

const TABLES = [
  products,
  productOptions,
  productVariants,
  productMedia,
  collections,
  collectionProducts,
  sampleRecords,
];

describe('the catalog’s tables', () => {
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

  it('names a sample once, and loses it with what it names', () => {
    const { foreignKeys, uniqueConstraints } = getTableConfig(sampleRecords);
    const named = foreignKeys.filter((key) => key.reference().columns.length === 2);
    expect(named.map((key) => key.onDelete)).toEqual(['cascade', 'cascade']);
    expect(uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name))).toEqual(
      expect.arrayContaining([
        ['storeId', 'productId'],
        ['storeId', 'collectionId'],
      ]),
    );
  });
});
