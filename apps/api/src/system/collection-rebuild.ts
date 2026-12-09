// Platform operators rebuild a store's automated collections (P2.4.3; CAT-005): every one is marked
// stale and announced with `collection.updated`, and the worker matches each again from its event.
// The request and its audit entry commit together in one transaction of the store. It opens that
// transaction itself, like store-status.ts: the CLI runs under Node's type stripping, which cannot
// load the decorated `UnitOfWork`.
import { type Clock, invariant, type Uuid } from '@sb/core';
import { type RuntimeDatabase, stores, withStore } from '@sb/db';
import { eq } from 'drizzle-orm';

import { CollectionMembership } from '../modules/catalog/application/collection-membership.ts';
import { CollectionStockRegistry } from '../modules/catalog/application/collection-stock.ts';
import { OutboxCollectionEvents } from '../modules/catalog/infrastructure/catalog-adapters.ts';
import { collectionRepositoryOf } from '../modules/catalog/infrastructure/postgres-collection-repository.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import { createTenantScope } from '../runtime/database/tenant-repository.ts';
import type { StoreContext } from '../runtime/tenant/store-context.ts';

export interface CollectionRebuildRequest {
  readonly storeId: Uuid;
  readonly operator: string;
}

export class CollectionRebuilder {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** How many automated collections the worker will rebuild. */
  rebuild(request: CollectionRebuildRequest): Promise<number> {
    return withStore(this.#db, request.storeId, async (tenant) => {
      const context: StoreContext = {
        storeId: request.storeId,
        actor: { kind: 'system', task: 'collections-rebuild' },
      };
      const transaction = asControlTransaction(tenant);
      const units = {
        scope: createTenantScope(context, tenant),
        context,
        controlTransaction: () => transaction,
      };
      const stale = await new CollectionMembership({
        clock: this.#clock,
        collections: collectionRepositoryOf(units),
        events: new OutboxCollectionEvents(units),
        // Marking stale reads no stock: the worker's rebuild does.
        stock: new CollectionStockRegistry(),
      }).requestRebuild();
      const [store] = await transaction
        .select({ organizationId: stores.organizationId })
        .from(stores)
        .where(eq(stores.id, request.storeId));
      invariant(store !== undefined, 'The operator named an existing store');
      await recordPlatformAudit(transaction, {
        action: 'collections.rebuild_requested',
        actor: { type: 'system', id: null },
        resourceType: 'store',
        resourceId: request.storeId,
        summary: { collections: stale.length, operator: request.operator },
        occurredAt: this.#clock.now(),
        organizationId: store.organizationId as Uuid,
        storeId: request.storeId,
      });
      return stale.length;
    });
  }
}
