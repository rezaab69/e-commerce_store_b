// One store transaction per request or job (engineering standards §4.2; system architecture §7.3).
// It lives in an async-local context rather than in a request-scoped provider: repositories read
// the open transaction, and calls into other modules made inside it join it (§6.3), at no cost.
import { AsyncLocalStorage } from 'node:async_hooks';

import { Inject, Injectable } from '@nestjs/common';
import { invariant, type Uuid } from '@sb/core';
import { type RuntimeDatabase, type TenantTransaction, withStore } from '@sb/db';

import { annotateCorrelation } from '../correlation.ts';
import { DATABASE } from '../tokens.ts';

interface OpenUnit {
  readonly storeId: Uuid;
  readonly transaction: TenantTransaction;
}

const units = new AsyncLocalStorage<OpenUnit>();

@Injectable()
export class UnitOfWork {
  readonly #db: RuntimeDatabase;

  constructor(@Inject(DATABASE) db: RuntimeDatabase) {
    this.#db = db;
  }

  /**
   * Runs `fn` in the store's transaction (`withStore`), committed when `fn` resolves and rolled
   * back when it throws. Inside an open unit of the same store, `fn` joins it. The tenant
   * interceptor (P1.3.1) and the job base class (P1.3.3) call this.
   */
  async run<T>(storeId: Uuid, fn: () => Promise<T>): Promise<T> {
    const open = units.getStore();
    if (open !== undefined) {
      invariant(open.storeId === storeId, 'A unit of work cannot switch to another store');
      return fn();
    }
    // Logs, spans and error reports from here on name the store (system architecture §7.3).
    annotateCorrelation({ storeId });
    return withStore(this.#db, storeId, (transaction) => units.run({ storeId, transaction }, fn));
  }

  /** The transaction of the current unit; repositories of tenant tables run their queries on it. */
  get transaction(): TenantTransaction {
    return this.#open().transaction;
  }

  /** The store of the current unit. */
  get storeId(): Uuid {
    return this.#open().storeId;
  }

  #open(): OpenUnit {
    const open = units.getStore();
    invariant(open !== undefined, 'No unit of work is open: run this inside UnitOfWork.run');
    return open;
  }
}
