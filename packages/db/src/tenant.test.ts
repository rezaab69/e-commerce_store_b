import { InvariantError, type Uuid } from '@sb/core';
import * as drizzleKitApi from 'drizzle-kit/api';
import { getTableConfig, index, text } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import type { RuntimeDatabase } from './connection.ts';
import { parseMigration } from './migrations/files.ts';
import { lintMigration } from './migrations/lint.ts';
import { STORE_ISOLATION_POLICY, tenantTable, withStore } from './tenant.ts';

/** The two functions of drizzle-kit's API used here; its own declarations do not resolve fully. */
interface DrizzleKitApi {
  readonly generateDrizzleJson: (
    imports: Record<string, unknown>,
    previousId?: string,
    schemaFilters?: string[],
    casing?: 'snake_case' | 'camelCase',
  ) => { readonly id: string };
  readonly generateMigration: (previous: unknown, current: unknown) => Promise<string[]>;
}

const { generateDrizzleJson, generateMigration } = drizzleKitApi as unknown as DrizzleKitApi;

const probes = tenantTable('probes', { label: text().notNull() }, (table) => [
  index('probes_store_id_label_idx').on(table.storeId, table.label),
]);

describe('tenantTable', () => {
  it('starts every table with id and store_id, unique together, under the store policy', () => {
    const config = getTableConfig(probes);

    expect(config.schema).toBe('tenant');
    expect(config.columns.map(({ name }) => name)).toEqual(['id', 'storeId', 'label']);
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(['probes_store_id_id_key']);
    expect(config.enableRLS).toBe(true);
    expect(config.policies.map(({ name, for: command }) => ({ name, command }))).toEqual([
      { name: STORE_ISOLATION_POLICY, command: 'all' },
    ]);
    expect(config.indexes.map(({ config: { name } }) => name)).toEqual([
      'probes_store_id_label_idx',
    ]);
  });

  it('refuses columns that would replace id or store_id', () => {
    expect(() => tenantTable('bad', { id: text() })).toThrow(InvariantError);
    expect(() => tenantTable('bad', { storeId: text() })).toThrow(InvariantError);
  });

  it('generates SQL that the migration lint accepts once FORCE is added in review', async () => {
    const empty = generateDrizzleJson({});
    const current = generateDrizzleJson({ probes }, empty.id, ['tenant'], 'snake_case');
    const generated = (await generateMigration(empty, current)).filter(
      // The reviewer removes CREATE SCHEMA: the bootstrap owns the schemas.
      (statement) => !statement.startsWith('CREATE SCHEMA'),
    );
    const sql = ["SET LOCAL lock_timeout = '5s';", ...generated].join(
      '\n--> statement-breakpoint\n',
    );
    const rules = (text: string): string[] =>
      lintMigration(parseMigration('0099_probes', text)).map(({ rule }) => rule);

    expect(rules(sql)).toEqual(['tenant-rls-forced']);
    expect(rules(`${sql};\nALTER TABLE "tenant"."probes" FORCE ROW LEVEL SECURITY;`)).toEqual([]);
  });
});

describe('withStore', () => {
  it('refuses a store that is not a canonical UUID before opening a transaction', async () => {
    const db = {
      transaction: () => {
        throw new Error('no transaction should open');
      },
    } as unknown as RuntimeDatabase;

    await expect(withStore(db, 'store_1' as Uuid, () => Promise.resolve())).rejects.toThrow(
      InvariantError,
    );
  });
});
