// Tenant tables and tenant transactions (data model §1.3; system architecture §7.3).
import { type Brand, invariant, isUuid, type Uuid } from '@sb/core';
import { sql } from 'drizzle-orm';

import type { RuntimeDatabase } from './connection.ts';

export { STORE_ISOLATION_POLICY, tenantTable } from './tenant-table.ts';

/** The transaction-local setting the policies read through `tenant.current_store_id()`. */
export const STORE_SETTING = 'app.store_id';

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
