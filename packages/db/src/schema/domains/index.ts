// The table of the domains module (data model §3): every hostname a store is served at. P1 writes
// the free `<handle>.<STORES_DOMAIN>` of each store (DOM-001); custom domains follow in P5-WP7.
import { sql } from 'drizzle-orm';
import { boolean, check, index, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { citext } from '../columns.ts';
import { platformSchema } from '../schemas.ts';
import { stores } from '../tenancy/index.ts';

export const DOMAIN_KINDS = ['platform', 'custom'] as const;

export const DOMAIN_VERIFICATION_STATUSES = ['pending', 'verified', 'failed'] as const;

export const DOMAIN_TLS_STATUSES = ['pending', 'active', 'failed'] as const;

export const domains = platformSchema.table(
  'domains',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    hostname: citext().notNull().unique('domains_hostname_key'),
    kind: text({ enum: DOMAIN_KINDS }).notNull(),
    isPrimary: boolean().notNull(),
    verificationStatus: text({ enum: DOMAIN_VERIFICATION_STATUSES }).notNull(),
    verificationToken: text(),
    tlsStatus: text({ enum: DOMAIN_TLS_STATUSES }).notNull(),
    providerRef: text(),
    verifiedAt: timestamp({ withTimezone: true }),
    lastCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('domains_store_id_idx').on(table.storeId),
    // One primary hostname per store (data model §3).
    uniqueIndex('domains_one_primary_per_store_idx')
      .on(table.storeId)
      .where(sql`is_primary`),
    check('domains_kind_check', sql`kind in ('platform', 'custom')`),
    check(
      'domains_verification_status_check',
      sql`verification_status in ('pending', 'verified', 'failed')`,
    ),
    check('domains_tls_status_check', sql`tls_status in ('pending', 'active', 'failed')`),
  ],
);
