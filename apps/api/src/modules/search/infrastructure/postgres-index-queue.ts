// The store's changes not yet indexed (`tenant.search_index_queue`; P2.5.3). One row per product
// or collection: a second change before the sync moves its revision, and the sync removes a row
// only at the revision it read, so a change made while it ran stays queued.
import type { Uuid } from '@sb/core';
import { searchIndexQueue } from '@sb/db';
import { and, asc, count, eq, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { IndexQueue, QueueEntry, QueueTargetKind } from '../application/ports.ts';

class PostgresIndexQueue extends TenantRepository implements IndexQueue {
  async enqueue(kind: QueueTargetKind, targetId: Uuid, at: Date): Promise<void> {
    await this.tx
      .insert(searchIndexQueue)
      .values({ storeId: this.storeId, targetKind: kind, targetId, enqueuedAt: at })
      .onConflictDoUpdate({
        target: [searchIndexQueue.storeId, searchIndexQueue.targetKind, searchIndexQueue.targetId],
        set: { revision: sql`${searchIndexQueue.revision} + 1` },
      });
  }

  async oldest(limit: number): Promise<readonly QueueEntry[]> {
    const rows = await this.tx
      .select({
        kind: searchIndexQueue.targetKind,
        targetId: searchIndexQueue.targetId,
        revision: searchIndexQueue.revision,
      })
      .from(searchIndexQueue)
      .where(this.ofStore(searchIndexQueue.storeId))
      .orderBy(asc(searchIndexQueue.enqueuedAt), asc(searchIndexQueue.id))
      .limit(limit);
    return rows.map((row) => ({ ...row, targetId: row.targetId as Uuid }));
  }

  async remove(entries: readonly QueueEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.tx
      .delete(searchIndexQueue)
      .where(
        and(
          this.ofStore(searchIndexQueue.storeId),
          or(
            ...entries.map((entry) =>
              and(
                eq(searchIndexQueue.targetKind, entry.kind),
                eq(searchIndexQueue.targetId, entry.targetId),
                eq(searchIndexQueue.revision, entry.revision),
              ),
            ),
          ),
        ),
      );
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(searchIndexQueue)
      .where(this.ofStore(searchIndexQueue.storeId));
    return row?.count ?? 0;
  }
}

/** The queue of the open unit's store; outside a unit it throws. */
export function indexQueueOf(units: Pick<UnitOfWork, 'scope'>): () => IndexQueue {
  return () => new PostgresIndexQueue(units.scope);
}
