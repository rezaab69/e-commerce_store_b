// One store transaction per request or job (engineering standards §4.2; system architecture §7.3).
// It lives in an async-local context rather than in a request-scoped provider: repositories read
// the open transaction, and calls into other modules made inside it join it (§6.3), at no cost.
import { AsyncLocalStorage } from 'node:async_hooks';

import { Inject, Injectable } from '@nestjs/common';
import { invariant } from '@sb/core';
import { type RuntimeDatabase, type TenantTransaction, withStore } from '@sb/db';

import type { ApiEnv } from '../../env.ts';
import { annotateCorrelation } from '../correlation.ts';
import type { StoreContext } from '../tenant/store-context.ts';
import { API_ENV, DATABASE } from '../tokens.ts';
import { asControlTransaction, type ControlTransaction } from './control-transaction.ts';
import { StoreShares } from './store-shares.ts';
import { createTenantScope, type TenantScope } from './tenant-repository.ts';

interface OpenUnit {
  readonly scope: TenantScope;
  readonly transaction: TenantTransaction;
  /** Work to run once the transaction has committed, in order. */
  readonly afterCommit: (() => Promise<void>)[];
}

const units = new AsyncLocalStorage<OpenUnit>();

@Injectable()
export class UnitOfWork {
  readonly #db: RuntimeDatabase;
  readonly #shares: StoreShares;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(API_ENV) env: Pick<ApiEnv, 'DATABASE_POOL_MAX'>,
  ) {
    this.#db = db;
    // Half of the connections: whatever one store does, the others have the rest.
    this.#shares = new StoreShares(Math.ceil(env.DATABASE_POOL_MAX / 2));
  }

  /**
   * Runs `fn` in the store's transaction (`withStore`), committed when `fn` resolves and rolled
   * back when it throws. Inside an open unit of the same store, `fn` joins it and keeps its
   * context. The tenant interceptor, the tenant job processor and provisioning call this.
   */
  async run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T> {
    const open = units.getStore();
    if (open !== undefined) {
      invariant(
        open.scope.context.storeId === context.storeId,
        'A unit of work cannot switch to another store',
      );
      return fn();
    }
    // Logs, spans and error reports from here on name the store (system architecture §7.3).
    annotateCorrelation({ storeId: context.storeId });
    const afterCommit: (() => Promise<void>)[] = [];
    const result = await this.#shares.run(context.storeId, () =>
      withStore(this.#db, context.storeId, (transaction) =>
        units.run({ scope: createTenantScope(context, transaction), transaction, afterCommit }, fn),
      ),
    );
    for (const work of afterCommit) await work();
    return result;
  }

  /**
   * Runs `work` once the current unit has committed, or now outside a unit; never after a
   * rollback. For what must not happen before the data it refers to is visible, such as queueing
   * a job that reads it. `work` handles its own failures: the unit has committed already.
   */
  async afterCommit(work: () => Promise<void>): Promise<void> {
    const open = units.getStore();
    if (open === undefined) {
      await work();
      return;
    }
    open.afterCommit.push(work);
  }

  /** The current unit, from which repositories of tenant tables are built (`TenantRepository`). */
  get scope(): TenantScope {
    return this.#open().scope;
  }

  /** The store and actor of the current unit. */
  get context(): StoreContext {
    return this.#open().scope.context;
  }

  /**
   * The current unit's transaction for control-plane (`platform`) tables, which have no
   * row-level security; `undefined` outside a unit. A module's control-plane work inside a store
   * request joins it, so the request holds one connection, not two.
   */
  controlTransaction(): ControlTransaction | undefined {
    const open = units.getStore();
    return open === undefined ? undefined : asControlTransaction(open.transaction);
  }

  #open(): OpenUnit {
    const open = units.getStore();
    invariant(open !== undefined, 'No unit of work is open: run this inside UnitOfWork.run');
    return open;
  }
}
