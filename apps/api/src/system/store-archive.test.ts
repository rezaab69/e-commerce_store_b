import * as schema from '@sb/db';
import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { ARCHIVED_TABLES, TABLES_LEFT_OUT } from './store-archive.ts';

const tables = Object.values(schema as Record<string, unknown>)
  .filter((value): value is PgTable => is(value, PgTable))
  .filter((table) => getTableConfig(table).schema === 'tenant');

/** Drizzle derives a column's name from its property. */
const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const columnsOf = (table: PgTable) => getTableConfig(table).columns.map(({ name }) => snake(name));

describe('what a store’s archive holds (DAT-002)', () => {
  it('is decided for every tenant table', () => {
    expect([...Object.keys(ARCHIVED_TABLES), ...TABLES_LEFT_OUT].toSorted()).toEqual(
      tables.map((table) => getTableName(table)).toSorted(),
    );
  });

  it('is nothing that opens something: no token, password, credential or address of a file', () => {
    const secret = /token|password|hash|secret|credential|encrypted|_key(?:_|$)/;
    const taken = tables.flatMap((table) => {
      const name = getTableName(table);
      const leftOut = ARCHIVED_TABLES[name];
      if (leftOut === undefined) return [];
      return columnsOf(table)
        .filter((column) => secret.test(column) && !leftOut.includes(column))
        .map((column) => `${name}.${column}`);
    });
    // The half of a key that is in DNS for everybody, and whether the storefront has a password,
    // not which one.
    expect(taken).toEqual([
      'sender_domains.public_key',
      'store_settings.storefront_password_enabled',
    ]);
  });

  it('leaves out only columns that exist', () => {
    for (const table of tables) {
      const leftOut = ARCHIVED_TABLES[getTableName(table)] ?? [];
      expect(columnsOf(table)).toEqual(expect.arrayContaining([...leftOut]));
    }
  });
});
