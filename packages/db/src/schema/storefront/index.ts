// The table of the storefront module (data model §3): the publishable keys headless storefronts
// name their store with (API design §4). It belongs to the control plane: a key is looked up
// before any store is known. A key is public, not a secret, so it is stored as it is.
import { sql } from 'drizzle-orm';
import { check, index, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { platformSchema } from '../schemas.ts';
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
