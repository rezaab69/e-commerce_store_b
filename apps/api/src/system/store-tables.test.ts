import * as schema from '@sb/db';
import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  DELETED_PLATFORM_TABLES,
  DELETED_TABLES,
  EXPIRING_TABLES,
  FINANCIAL_TABLES,
} from './store-tables.ts';

const tables = Object.values(schema as Record<string, unknown>)
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => ({ config: getTableConfig(table), name: getTableName(table) }));
const inSchema = (name: string) => tables.filter(({ config }) => config.schema === name);

/** Each table with those it refers to without a cascade. */
const references = tables.map(({ config, name }) => ({
  name,
  to: config.foreignKeys
    .filter(({ onDelete }) => onDelete !== 'cascade')
    .map((key) => getTableName(key.reference().foreignTable))
    .filter((to) => to !== name),
}));

describe('what happens to the tables of a deleted store (TEN-009)', () => {
  it('is decided for every tenant table', () => {
    const decided = [...DELETED_TABLES, ...FINANCIAL_TABLES, ...EXPIRING_TABLES];

    expect(inSchema('tenant').length).toBeGreaterThan(70);
    expect(decided.toSorted()).toEqual(
      inSchema('tenant')
        .map(({ name }) => name)
        .toSorted(),
    );
  });

  it('is decided for every table of the control plane that names a store', () => {
    const kept = [
      // What the platform itself has to keep, and what expires by itself. A report of abuse says
      // why a store was taken down, also once it is gone.
      'abuse_reports',
      'audit_logs',
      'billing_invoices',
      'billing_payments',
      'outbox_events',
    ];
    const naming = inSchema('platform')
      .filter(({ config }) =>
        config.columns.some(({ name }) => ['storeId', 'store_id'].includes(name)),
      )
      .map(({ name }) => name);

    expect([...DELETED_PLATFORM_TABLES, ...kept].toSorted()).toEqual(naming.toSorted());
  });

  it.each([
    ['deleted', DELETED_TABLES],
    ['financial', FINANCIAL_TABLES],
    ['platform', DELETED_PLATFORM_TABLES],
  ] as const)('goes from the referring tables to the referred ones (%s)', (_, list) => {
    const position = new Map<string, number>(list.map((name, index) => [name, index]));
    for (const { name, to } of references) {
      const own = position.get(name);
      if (own === undefined) continue;
      for (const referred of to) {
        const other = position.get(referred);
        if (other !== undefined) expect(own, `${name} → ${referred}`).toBeLessThan(other);
      }
    }
  });

  it('keeps no record that points to a deleted one, but for the customer of an order', () => {
    const deleted = new Set<string>(DELETED_TABLES);
    const pointing = references
      .filter(({ name }) => (FINANCIAL_TABLES as readonly string[]).includes(name))
      .flatMap(({ name, to }) => to.filter((t) => deleted.has(t)).map((t) => `${name} → ${t}`));

    expect(pointing).toEqual(['orders → customers']);
  });
});
