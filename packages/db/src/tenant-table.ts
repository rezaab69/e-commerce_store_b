// Tenant tables (data model §1.3). Apart from `tenant.ts`, whose transactions need the
// connection, so that schema files can use `tenantTable` without a dependency cycle.
import { invariant } from '@sb/core';
import { type BuildColumns, type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  type PgColumnBuilderBase,
  pgPolicy,
  type PgTableExtraConfigValue,
  type PgTableWithColumns,
  primaryKey,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantSchema } from './schema/schemas.ts';

export const STORE_ISOLATION_POLICY = 'store_isolation';

const IS_CURRENT_STORE = sql`store_id = (select tenant.current_store_id())`;

function tenantColumns() {
  return {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid().notNull(),
  };
}

type TenantColumns = ReturnType<typeof tenantColumns>;

type TenantTable<TName extends string, TColumns extends Record<string, PgColumnBuilderBase>> = Omit<
  PgTableWithColumns<{
    name: TName;
    schema: 'tenant';
    columns: BuildColumns<TName, TenantColumns & TColumns, 'pg'>;
    dialect: 'pg';
  }>,
  'enableRLS'
>;

/**
 * A table of the data plane: `id` (UUIDv7) and `store_id` first, `UNIQUE (store_id, id)` as the
 * target of composite foreign keys, row-level security enabled, and the `store_isolation` policy.
 * drizzle-kit cannot write `FORCE ROW LEVEL SECURITY`: add it when reviewing the generated
 * migration; the migration lint fails until it is there.
 */
export function tenantTable<
  TName extends string,
  TColumns extends Record<string, PgColumnBuilderBase>,
>(
  name: TName,
  columns: TColumns,
  extraConfig?: (
    self: BuildExtraConfigColumns<TName, TenantColumns & TColumns, 'pg'>,
  ) => PgTableExtraConfigValue[],
): TenantTable<TName, TColumns> {
  invariant(
    !('id' in columns) && !('storeId' in columns),
    `Tenant table ${name} must not define id or storeId itself`,
  );
  return tenantSchema
    .table(name, { ...tenantColumns(), ...columns }, (self) => [
      unique(`${name}_store_id_id_key`).on(self.storeId, self.id),
      pgPolicy(STORE_ISOLATION_POLICY, {
        as: 'permissive',
        for: 'all',
        to: 'public',
        using: IS_CURRENT_STORE,
        withCheck: IS_CURRENT_STORE,
      }),
      ...(extraConfig?.(self) ?? []),
    ])
    .enableRLS();
}

function partitionedColumns() {
  return {
    id: uuid()
      .notNull()
      .default(sql`uuidv7()`),
    storeId: uuid().notNull(),
    /** The partition key: rows are range-partitioned by month on it (data model §1.5). */
    occurredAt: timestamp({ withTimezone: true }).notNull(),
  };
}

type PartitionedColumns = ReturnType<typeof partitionedColumns>;

type PartitionedTenantTable<
  TName extends string,
  TColumns extends Record<string, PgColumnBuilderBase>,
> = Omit<
  PgTableWithColumns<{
    name: TName;
    schema: 'tenant';
    columns: BuildColumns<TName, PartitionedColumns & TColumns, 'pg'>;
    dialect: 'pg';
  }>,
  'enableRLS'
>;

/**
 * An append-only, high-volume table of the data plane, range-partitioned by month on
 * `occurred_at` (data model §1.5). PostgreSQL requires the partition key in every unique
 * constraint, so its key is `(store_id, id, occurred_at)`; nothing references such a table.
 * drizzle-kit writes neither `PARTITION BY` nor `FORCE ROW LEVEL SECURITY`: add both when
 * reviewing the generated migration, and create its partitions there.
 */
export function partitionedTenantTable<
  TName extends string,
  TColumns extends Record<string, PgColumnBuilderBase>,
>(
  name: TName,
  columns: TColumns,
  extraConfig?: (
    self: BuildExtraConfigColumns<TName, PartitionedColumns & TColumns, 'pg'>,
  ) => PgTableExtraConfigValue[],
): PartitionedTenantTable<TName, TColumns> {
  invariant(
    !('id' in columns) && !('storeId' in columns) && !('occurredAt' in columns),
    `Tenant table ${name} must not define id, storeId or occurredAt itself`,
  );
  return tenantSchema
    .table(name, { ...partitionedColumns(), ...columns }, (self) => [
      primaryKey({ name: `${name}_pkey`, columns: [self.storeId, self.id, self.occurredAt] }),
      pgPolicy(STORE_ISOLATION_POLICY, {
        as: 'permissive',
        for: 'all',
        to: 'public',
        using: IS_CURRENT_STORE,
        withCheck: IS_CURRENT_STORE,
      }),
      ...(extraConfig?.(self) ?? []),
    ])
    .enableRLS();
}
