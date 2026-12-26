// The table of the domains module (data model §3): every hostname a store is served at, the free
// `<handle>.<STORES_DOMAIN>` (DOM-001) and the merchant's own (DOM-002). Several stores may ask for
// one hostname; only one can be verified there.
import { sql } from 'drizzle-orm';
import { boolean, check, index, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { citext } from '../columns.ts';
import { platformSchema } from '../schemas.ts';
import { stores } from '../tenancy/index.ts';

export const DOMAIN_KINDS = ['platform', 'custom'] as const;

export const DOMAIN_VERIFICATION_STATUSES = ['pending', 'verified', 'failed'] as const;

export const DOMAIN_TLS_STATUSES = ['pending', 'active', 'failed'] as const;

/** What keeps a domain from serving its store (P5.7.2). */
export const DOMAIN_PROBLEMS = [
  'dns_unavailable',
  'ownership_missing',
  'ownership_mismatch',
  'taken',
  'not_routed',
  'certificate',
] as const;

export const domains = platformSchema.table(
  'domains',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    hostname: citext().notNull(),
    kind: text({ enum: DOMAIN_KINDS }).notNull(),
    isPrimary: boolean().notNull(),
    verificationStatus: text({ enum: DOMAIN_VERIFICATION_STATUSES }).notNull(),
    verificationToken: text(),
    tlsStatus: text({ enum: DOMAIN_TLS_STATUSES }).notNull(),
    providerRef: text(),
    problem: text({ enum: DOMAIN_PROBLEMS }),
    /** Since when something has been missing. */
    failingSince: timestamp({ withTimezone: true }),
    /** When the worker looks again; null when it does not by itself. */
    nextCheckAt: timestamp({ withTimezone: true }),
    verifiedAt: timestamp({ withTimezone: true }),
    lastCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('domains_store_id_hostname_key').on(table.storeId, table.hostname),
    // One store per hostname (DOM-004): whoever proved it, not whoever asked first.
    uniqueIndex('domains_one_verified_per_hostname_idx')
      .on(table.hostname)
      .where(sql`verification_status = 'verified'`),
    index('domains_next_check_at_idx')
      .on(table.nextCheckAt)
      .where(sql`next_check_at is not null`),
    // One primary hostname per store (data model §3).
    uniqueIndex('domains_one_primary_per_store_idx')
      .on(table.storeId)
      .where(sql`is_primary`),
    check('domains_kind_check', sql`kind in ('platform', 'custom')`),
    check(
      'domains_verification_status_check',
      sql`verification_status in ('pending', 'verified', 'failed')`,
    ),
    check(
      'domains_problem_check',
      sql`problem in ('dns_unavailable', 'ownership_missing', 'ownership_mismatch', 'taken', 'not_routed', 'certificate')`,
    ),
    check('domains_tls_status_check', sql`tls_status in ('pending', 'active', 'failed')`),
  ],
);
