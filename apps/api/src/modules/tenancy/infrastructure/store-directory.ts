// Every store of the platform, for the worker's nightly jobs that visit each store's own data
// (data-plane modules such as media cleanup). It reads only the store registry
// (`platform.stores`), in identifier order, a page at a time; what a job then does in a store runs
// in that store's unit of work, under row-level security.
import type { Uuid } from '@sb/core';
import { type RuntimeDatabase, stores } from '@sb/db';
import { asc, gt } from 'drizzle-orm';

export class StoreDirectory {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** Up to `limit` store identifiers after `after` (from the first with `null`), ascending. */
  async storeIdsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]> {
    const rows = await this.#db
      .select({ id: stores.id })
      .from(stores)
      .where(after === null ? undefined : gt(stores.id, after))
      .orderBy(asc(stores.id))
      .limit(limit);
    // Verified boundary: store identifiers are UUIDs.
    return rows.map((row) => row.id as Uuid);
  }
}
