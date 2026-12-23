// Tables of the customers module (data model §5; security §5.2): a store's customers, their
// addresses, and what lets a shopper sign in to the account of that one store. The same email in
// two stores is two unrelated customers. A one-time code and a session's token are never stored,
// only their hash. The columns that hold personal data are tagged `pii` in the migration.
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  inet,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { citext } from '../columns.ts';

export const CUSTOMER_STATES = ['guest', 'registered', 'disabled', 'erased'] as const;

/** Where a customer's consent to marketing, or its withdrawal, was given (CUS-003). */
export const CONSENT_SOURCES = ['checkout', 'account', 'newsletter', 'admin', 'import'] as const;

/** A customer: a guest until the first sign-in, then registered. */
export const customers = tenantTable(
  'customers',
  {
    /** Null only once erased. */
    email: citext(),
    phone: text(),
    firstName: text().notNull(),
    lastName: text().notNull(),
    /** The language to write to them in; the store's own when null. */
    locale: text(),
    state: text({ enum: CUSTOMER_STATES }).notNull(),
    acceptsEmailMarketing: boolean().notNull(),
    /** When and where the consent was last given or withdrawn; null while never asked. */
    marketingConsentAt: timestamp({ withTimezone: true }),
    marketingConsentSource: text({ enum: CONSENT_SOURCES }),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The merchant's, never shown to the customer. */
    note: text().notNull(),
    /** Kept by the orders module from its events (P4-WP8). */
    ordersCount: integer().notNull().default(0),
    totalSpentAmount: bigint({ mode: 'number' }).notNull().default(0),
    lastOrderAt: timestamp({ withTimezone: true }),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('customers_store_id_email_key').on(table.storeId, table.email),
    // The admin's list, newest first.
    index('customers_store_id_created_at_id_idx').on(table.storeId, table.createdAt, table.id),
    check('customers_state_check', sql`state in ('guest', 'registered', 'disabled', 'erased')`),
    check('customers_email_check', sql`email is not null or state = 'erased'`),
    check(
      'customers_consent_source_check',
      sql`marketing_consent_source in ('checkout', 'account', 'newsletter', 'admin', 'import')`,
    ),
    // Consent is recorded with its time and source, or it is no consent (CUS-003).
    check(
      'customers_consent_check',
      sql`(marketing_consent_at is null) = (marketing_consent_source is null)
        and (not accepts_email_marketing or marketing_consent_at is not null)`,
    ),
    check('customers_aggregates_check', sql`orders_count >= 0 and total_spent_amount >= 0`),
    check('customers_version_check', sql`version >= 1`),
  ],
);

export const customerAddresses = tenantTable(
  'customer_addresses',
  {
    customerId: uuid().notNull(),
    firstName: text().notNull(),
    lastName: text().notNull(),
    company: text().notNull(),
    address1: text().notNull(),
    address2: text().notNull(),
    city: text().notNull(),
    regionCode: text().notNull(),
    postalCode: text().notNull(),
    countryCode: text().notNull(),
    phone: text().notNull(),
    isDefault: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'customer_addresses_customer_fk',
      columns: [table.storeId, table.customerId],
      foreignColumns: [customers.storeId, customers.id],
    }).onDelete('cascade'),
    index('customer_addresses_store_id_customer_id_idx').on(table.storeId, table.customerId),
    uniqueIndex('customer_addresses_one_default_idx')
      .on(table.storeId, table.customerId)
      .where(sql`is_default`),
    check('customer_addresses_country_code_check', sql`country_code ~ '^[A-Z]{2}$'`),
  ],
);

/**
 * A request to sign in with a code sent by email. It names an email, not a customer: the answer to
 * a request never tells whether the store knows the address.
 */
export const customerAuthCodes = tenantTable(
  'customer_auth_codes',
  {
    email: citext().notNull(),
    /** Null until the worker has made the code it sends. */
    codeHash: text(),
    attempts: integer().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    // The newest code of an email.
    index('customer_auth_codes_store_id_email_created_at_idx').on(
      table.storeId,
      table.email,
      table.createdAt,
    ),
    // The nightly deletion.
    index('customer_auth_codes_store_id_expires_at_idx').on(table.storeId, table.expiresAt),
    check('customer_auth_codes_attempts_check', sql`attempts >= 0`),
  ],
);

/** A signed-in shopper, on the store that issued the session and on no other. */
export const customerSessions = tenantTable(
  'customer_sessions',
  {
    customerId: uuid().notNull(),
    /** Hex SHA-256 of the 256-bit token in the cookie. */
    tokenHash: text().notNull(),
    ip: inet(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'customer_sessions_customer_fk',
      columns: [table.storeId, table.customerId],
      foreignColumns: [customers.storeId, customers.id],
    }).onDelete('cascade'),
    unique('customer_sessions_store_id_token_hash_key').on(table.storeId, table.tokenHash),
    index('customer_sessions_store_id_customer_id_idx').on(table.storeId, table.customerId),
    index('customer_sessions_store_id_expires_at_idx').on(table.storeId, table.expiresAt),
    check('customer_sessions_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
  ],
);
