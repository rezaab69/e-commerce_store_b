// The tables of the storefront module (data model §3, §9): the product feeds, and the publishable keys headless storefronts
// name their store with (API design §4). It belongs to the control plane: a key is looked up
// before any store is known. A key is public, not a secret, so it is stored as it is.
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { platformSchema } from '../schemas.ts';
import { tenantTable } from '../../tenant-table.ts';
import { stores } from '../tenancy/index.ts';

export const publishableKeys = platformSchema.table(
  'publishable_keys',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** `pk_` and 32 characters of base64url: what a client sends. */
    key: text().notNull().unique('publishable_keys_key_key'),
    /** The origins whose pages may use the key; empty for any. */
    allowedOrigins: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('publishable_keys_store_id_created_at_id_idx').on(
      table.storeId,
      table.createdAt,
      table.id,
    ),
    check('publishable_keys_key_check', sql`key ~ '^pk_[A-Za-z0-9_-]{32}$'`),
  ],
);

export const PRODUCT_FEED_CHANNELS = ['google', 'meta'] as const;

/** The products of a store for a shopping or social catalog (MKT-002), made on a schedule. */
export const productFeeds = tenantTable(
  'product_feeds',
  {
    channel: text({ enum: PRODUCT_FEED_CHANNELS }).notNull(),
    isEnabled: boolean().notNull(),
    /** The file made last, in object storage; null until it was made once. */
    fileKey: text(),
    generatedAt: timestamp({ withTimezone: true }),
    itemsCount: integer().notNull().default(0),
    skippedCount: integer().notNull().default(0),
    /** When making it last failed, since `generated_at`. */
    failedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('product_feeds_store_id_channel_key').on(table.storeId, table.channel),
    check('product_feeds_channel_check', sql`channel in ('google', 'meta')`),
    check('product_feeds_counts_check', sql`items_count >= 0 and skipped_count >= 0`),
  ],
);
