// Platform operators reindex a store's products, or every store's (P2.5.4): the request is
// audited, then the first job of the reindex is queued, and the worker does the rest. A store is
// rewritten in place; every store is written to a new index that replaces the live one at the end,
// with no moment without results. Free of decorated classes: the CLI runs under Node's type
// stripping.
import { type Clock, invariant, type Uuid } from '@sb/core';
import { type RuntimeDatabase, stores } from '@sb/db';
import { eq } from 'drizzle-orm';

import {
  reindexRun,
  requestFullReindex,
  requestStoreReindex,
} from '../modules/search/infrastructure/search-jobs.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import type { JobQueue } from '../runtime/queue/job.ts';

export class SearchReindexer {
  readonly #db: RuntimeDatabase;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, queue: JobQueue, clock: Clock) {
    this.#db = db;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** Queues a reindex of the store, or of every store with null; the reindex's name. */
  async reindex(request: {
    readonly storeId: Uuid | null;
    readonly operator: string;
  }): Promise<string> {
    const now = this.#clock.now();
    const run = reindexRun(now);
    const { storeId } = request;
    await this.#db.transaction(async (raw) => {
      const transaction = asControlTransaction(raw);
      let organizationId: Uuid | null = null;
      if (storeId !== null) {
        const [store] = await transaction
          .select({ organizationId: stores.organizationId })
          .from(stores)
          .where(eq(stores.id, storeId));
        invariant(store !== undefined, 'The operator named an existing store');
        organizationId = store.organizationId as Uuid;
      }
      await recordPlatformAudit(transaction, {
        action: 'search.reindex_requested',
        actor: { type: 'system', id: null },
        resourceType: storeId === null ? 'platform' : 'store',
        resourceId: storeId,
        summary: { scope: storeId === null ? 'all' : 'store', run, operator: request.operator },
        occurredAt: now,
        organizationId,
        storeId,
      });
    });
    await (storeId === null
      ? requestFullReindex(this.#queue, run)
      : requestStoreReindex(this.#queue, storeId, run));
    return run;
  }
}
