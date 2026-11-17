// Tenant tables and tenant transactions (data model §1.3; system architecture §7.3).
import { type Brand, invariant, isUuid, type Uuid } from '@sb/core';
import { type BuildColumns, type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  type PgColumnBuilderBase,
  pgPolicy,
  type PgTableExtraConfigValue,
  type PgTableWithColumns,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import type { RuntimeDatabase } from './connection.ts';
import { tenantSchema } from './schema/schemas.ts';

/** The transaction-local setting the policies read through `tenant.current_store_id()`. */
export const STORE_SETTING = 'app.store_id';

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

type RuntimeTransaction = Parameters<Parameters<RuntimeDatabase['transaction']>[0]>[0];

/**
 * A transaction scoped to one store. Repositories of tenant tables accept only this type, so they
 * cannot run outside `withStore` (P1-WP3).
 */
export type TenantTransaction = Brand<RuntimeTransaction, 'TenantTransaction'>;

/**
 * Runs `fn` in one transaction of the runtime role whose first statement sets the store
 * (`set_config('app.store_id', …, true)`, transaction-local). Row-level security then shows and
 * accepts only that store's rows; the setting ends with the transaction.
 */
export async function withStore<T>(
  db: RuntimeDatabase,
  storeId: Uuid,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  invariant(isUuid(storeId), 'withStore needs the store as a canonical UUID');
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${STORE_SETTING}, ${storeId}, true)`);
    // Verified boundary: the first statement of this transaction scoped it to the store.
    return fn(tx as TenantTransaction);
  });
}
