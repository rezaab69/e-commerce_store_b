// Isolation layer 2 (system architecture §7.4): repositories of tenant tables are built from the
// open unit of work and filter by its store. The tenant transaction is reachable only through
// this base class: a `TenantScope` is opaque, and only `UnitOfWork` makes one, inside `withStore`.
// Row-level security (layer 3) still applies to whatever a repository runs.
import { invariant, type Uuid } from '@sb/core';
import type { TenantTransaction } from '@sb/db';
import { eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import type { StoreContext } from '../tenant/store-context.ts';

/** The open unit of work as repositories receive it; see `UnitOfWork.scope`. */
export interface TenantScope {
  readonly context: StoreContext;
}

const transactions = new WeakMap<TenantScope, TenantTransaction>();

/** For `UnitOfWork` only: the scope of a unit it opened with `withStore`. */
export function createTenantScope(
  context: StoreContext,
  transaction: TenantTransaction,
): TenantScope {
  const scope: TenantScope = Object.freeze({ context });
  transactions.set(scope, transaction);
  return scope;
}

/**
 * The base of every repository of `tenant.*` tables. A subclass runs its queries on `tx`, writes
 * `storeId` into the rows it inserts, and puts `ofStore(table.storeId)` into every condition.
 */
export abstract class TenantRepository {
  protected readonly tx: TenantTransaction;
  protected readonly storeId: Uuid;

  constructor(scope: TenantScope) {
    const transaction = transactions.get(scope);
    invariant(transaction !== undefined, 'A tenant repository is built from UnitOfWork.scope');
    this.tx = transaction;
    this.storeId = scope.context.storeId;
  }

  /** `store_id = <the unit's store>`: the application's own store filter. */
  protected ofStore(storeIdColumn: PgColumn): SQL {
    return eq(storeIdColumn, this.storeId);
  }
}
