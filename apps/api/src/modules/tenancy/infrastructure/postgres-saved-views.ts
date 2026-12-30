// `tenant.saved_views` (P8.7.5), in the store's unit of work.
import type { Uuid } from '@sb/core';
import { savedViews } from '@sb/db';
import { and, asc, eq, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  SavedViewRecord,
  SavedViewRepository,
  ViewedList,
} from '../application/saved-views.ts';

function recordOf(row: typeof savedViews.$inferSelect): SavedViewRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds, and only `insert` writes the
    // query, as its contract gives it.
    id: row.id as Uuid,
    list: row.list,
    name: row.name,
    query: row.query as Record<string, string>,
    createdBy: row.createdBy as Uuid | null,
    createdAt: row.createdAt,
  };
}

class PostgresSavedViews extends TenantRepository implements SavedViewRepository {
  async list(list: ViewedList): Promise<readonly SavedViewRecord[]> {
    const rows = await this.tx
      .select()
      .from(savedViews)
      .where(and(this.ofStore(savedViews.storeId), eq(savedViews.list, list)))
      .orderBy(asc(sql`lower(${savedViews.name})`));
    return rows.map(recordOf);
  }

  async find(id: Uuid): Promise<SavedViewRecord | null> {
    const [row] = await this.tx
      .select()
      .from(savedViews)
      .where(and(this.ofStore(savedViews.storeId), eq(savedViews.id, id)));
    return row === undefined ? null : recordOf(row);
  }

  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`saved-views:${this.storeId}`}, 0))`,
    );
  }

  async insert(view: SavedViewRecord): Promise<void> {
    await this.tx.insert(savedViews).values({ ...view, storeId: this.storeId });
  }

  async remove(id: Uuid): Promise<void> {
    await this.tx
      .delete(savedViews)
      .where(and(this.ofStore(savedViews.storeId), eq(savedViews.id, id)));
  }
}

export function savedViewsOf(units: Pick<UnitOfWork, 'scope'>): () => SavedViewRepository {
  return () => new PostgresSavedViews(units.scope);
}
