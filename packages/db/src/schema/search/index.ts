// Tables of the search module (system architecture §11; P2-WP5). The index itself lives in
// Meilisearch and is rebuilt from the database; the database keeps only what is still to be sent:
// each product or collection whose documents changed, once, until the worker has indexed it.
import { sql } from 'drizzle-orm';
import { check, index, integer, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

/** What changed: a product, or a collection, whose products are then indexed again. */
export const SEARCH_TARGET_KINDS = ['product', 'collection'] as const;

/**
 * The store's changes not yet in the index. `target_id` has no foreign key: a collection is
 * deleted outright, and its row must outlive it so that its products are indexed without it.
 * `revision` moves each time the target changes again, so the worker removes only the rows it
 * indexed and keeps a change that arrived meanwhile.
 */
export const searchIndexQueue = tenantTable(
  'search_index_queue',
  {
    targetKind: text({ enum: SEARCH_TARGET_KINDS }).notNull(),
    targetId: uuid().notNull(),
    revision: integer().notNull().default(1),
    enqueuedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('search_index_queue_store_id_target_kind_target_id_key').on(
      table.storeId,
      table.targetKind,
      table.targetId,
    ),
    // The oldest changes first.
    index('search_index_queue_store_id_enqueued_at_id_idx').on(
      table.storeId,
      table.enqueuedAt,
      table.id,
    ),
    check('search_index_queue_target_kind_check', sql`target_kind in ('product', 'collection')`),
    check('search_index_queue_revision_check', sql`revision >= 1`),
  ],
);
