// Tables of the tenancy module (data model §3 and §7): organizations and their members, roles,
// the store registry, store memberships and invitations in the control plane; each store's settings and
// counters in the data plane. Data-plane rows refer to the store only by `store_id`, without a
// foreign key into the control plane (system architecture §7.6). Timestamps have no database
// default: the writer sets them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  inet,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { citext } from '../columns.ts';
import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';

export const ORGANIZATION_ROLES = ['owner', 'admin', 'member'] as const;

export const ORGANIZATION_STATUSES = ['active', 'suspended', 'closed'] as const;

/** TEN-006; transitions in system architecture §7.7. */
export const STORE_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'closed'] as const;
/** Who can take a store out of service. */
const STORE_SUSPENDERS = ['billing', 'platform'] as const;

export const STORE_COUNTER_KEYS = ['order_number', 'invoice_number', 'draft_number'] as const;

export const WEIGHT_UNITS = ['kg', 'g', 'lb', 'oz'] as const;

export const organizations = platformSchema.table(
  'organizations',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    name: text().notNull(),
    ownerUserId: uuid()
      .notNull()
      .references(() => users.id),
    billingEmail: citext().notNull(),
    countryCode: text(),
    status: text({ enum: ORGANIZATION_STATUSES }).notNull(),
    /** Whoever works in its stores has to sign in with a second factor (IDN-009). */
    mfaRequired: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [check('organizations_status_check', sql`status in ('active', 'suspended', 'closed')`)],
);

/**
 * An organization that makes apps or themes for others (P8-WP3; ADR-027), as merchants see it.
 * Having the row is being a partner.
 */
export const partners = platformSchema.table('partners', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  contactEmail: citext().notNull(),
  websiteUrl: text(),
  createdAt: timestamp({ withTimezone: true }).notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
});

export const organizationMembers = platformSchema.table(
  'organization_members',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text({ enum: ORGANIZATION_ROLES }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('organization_members_organization_id_user_id_key').on(
      table.organizationId,
      table.userId,
    ),
    index('organization_members_user_id_idx').on(table.userId),
    check('organization_members_role_check', sql`role in ('owner', 'admin', 'member')`),
  ],
);

export const stores = platformSchema.table(
  'stores',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    handle: citext().notNull().unique('stores_handle_key'),
    name: text().notNull(),
    status: text({ enum: STORE_STATUSES }).notNull(),
    countryCode: text().notNull(),
    currencyCode: text().notNull(),
    timezone: text().notNull(),
    defaultLocale: text().notNull(),
    /** The cell that serves the store (system architecture §7.6); one cell in v1. */
    cellId: text().notNull(),
    /** When every provisioning step had run; null while provisioning is incomplete. */
    provisionedAt: timestamp({ withTimezone: true }),
    /** A partner's store to build and test in: it never launches (ADR-027). */
    isDevelopment: boolean().notNull().default(false),
    launchedAt: timestamp({ withTimezone: true }),
    closedAt: timestamp({ withTimezone: true }),
    statusChangedAt: timestamp({ withTimezone: true }).notNull(),
    /**
     * Who stopped the store: `billing` ends when somebody pays, `platform` only by staff. A store
     * that was closed keeps it, so that closing and reopening does not lift a suspension.
     */
    suspendedBy: text({ enum: STORE_SUSPENDERS }),
    /** When the data of a closed store was deleted; what the law requires is kept (security §9). */
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('stores_organization_id_idx').on(table.organizationId, table.createdAt),
    check(
      'stores_status_check',
      sql`status in ('trial', 'active', 'past_due', 'suspended', 'closed')`,
    ),
    check(
      'stores_suspended_by_check',
      sql`(suspended_by is null or (suspended_by in ('billing', 'platform') and status in ('suspended', 'closed'))) and (status <> 'suspended' or suspended_by is not null)`,
    ),
    check('stores_development_check', sql`not is_development or launched_at is null`),
    check('stores_deleted_at_check', sql`deleted_at is null or status = 'closed'`),
  ],
);

/** System presets have no store (P1.4.1 seeds them); a store's own roles name it. */
export const roles = platformSchema.table(
  'roles',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid().references(() => stores.id, { onDelete: 'cascade' }),
    key: text().notNull(),
    name: text().notNull(),
    permissions: text().array().notNull(),
    isSystem: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    /** Of a store's own role (IDN-012); invitations of the past go on naming it. */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('roles_store_id_key_key').on(table.storeId, table.key).nullsNotDistinct(),
    uniqueIndex('roles_store_id_name_key')
      .on(table.storeId, sql`lower(${table.name})`)
      .where(sql`store_id is not null and deleted_at is null`),
  ],
);

export const storeMembers = platformSchema.table(
  'store_members',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('store_members_store_id_user_id_key').on(table.storeId, table.userId),
    index('store_members_user_id_idx').on(table.userId),
  ],
);

/**
 * Invitations to join a store (IDN-004; security §5.1): bound to the invited email and single
 * use. `token_hash` is the SHA-256 of the emailed link's token, written by the worker when it
 * sends the email; resending replaces it, so only the newest link works. An invitation is open
 * while it is neither accepted nor revoked, and at most one per address and store is open.
 */
export const invitations = platformSchema.table(
  'invitations',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    email: citext().notNull(),
    roleId: uuid()
      .notNull()
      .references(() => roles.id),
    tokenHash: text().unique('invitations_token_hash_key'),
    invitedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    sentAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('invitations_open_store_id_email_key')
      .on(table.storeId, table.email)
      .where(sql`accepted_at is null and revoked_at is null`),
    index('invitations_store_id_idx').on(table.storeId, table.createdAt),
  ],
);

/** Exactly one row per store (data model §7); `general` and the other documents grow later. */
export const storeSettings = tenantTable(
  'store_settings',
  {
    pricesIncludeTax: boolean().notNull(),
    taxShipping: boolean().notNull(),
    orderNumberPrefix: text().notNull(),
    orderNumberSuffix: text().notNull(),
    weightUnit: text({ enum: WEIGHT_UNITS }).notNull(),
    isTestMode: boolean().notNull(),
    storefrontPasswordEnabled: boolean().notNull(),
    storefrontPasswordHash: text(),
    general: jsonb().notNull(),
    checkout: jsonb().notNull(),
    customerAccounts: jsonb().notNull(),
    /** Settings → Notifications (NTF-001). */
    notifications: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** What shoppers are asked and shown of reviews (CAT-011). */
    reviews: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Settings → Invoices (ORD-006). */
    invoices: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    seo: jsonb().notNull(),
    tracking: jsonb().notNull(),
    version: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('store_settings_store_id_key').on(table.storeId),
    check('store_settings_weight_unit_check', sql`weight_unit in ('kg', 'g', 'lb', 'oz')`),
  ],
);

/** Human-facing numbers per store (data model §1.2), incremented under a row lock. */
export const storeCounters = tenantTable(
  'store_counters',
  {
    key: text({ enum: STORE_COUNTER_KEYS }).notNull(),
    value: bigint({ mode: 'number' }).notNull(),
  },
  (table) => [
    unique('store_counters_store_id_key_key').on(table.storeId, table.key),
    check(
      'store_counters_key_check',
      sql`key in ('order_number', 'invoice_number', 'draft_number')`,
    ),
  ],
);

export const SAVED_VIEW_LISTS = ['products', 'orders', 'customers'] as const;

/** Views of the admin's lists that staff saved under a name, for the whole team (P8.7.5). */
export const savedViews = tenantTable(
  'saved_views',
  {
    list: text({ enum: SAVED_VIEW_LISTS }).notNull(),
    name: text().notNull(),
    /** The search of the list's address: text by field. */
    query: jsonb().notNull(),
    /** The user who saved it; users live in the control plane, so no foreign key. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('saved_views_store_id_list_name_key').on(
      table.storeId,
      table.list,
      sql`lower(${table.name})`,
    ),
    check('saved_views_list_check', sql`list in ('products', 'orders', 'customers')`),
  ],
);

export const LEGAL_AGREEMENTS = ['terms', 'privacy', 'dpa'] as const;

/**
 * Who accepted which version of a legal document, when and from where (DAT-003): a record for the
 * platform to show, so it can only be added to, and it outlives nobody's account by accident.
 */
export const legalAcceptances = platformSchema.table(
  'legal_acceptances',
  {
    id: uuid().primaryKey(),
    document: text({ enum: LEGAL_AGREEMENTS }).notNull(),
    /** The day the text is from. */
    version: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    /** For whom an owner accepted; `null` for what a person accepts themselves. */
    organizationId: uuid().references(() => organizations.id),
    acceptedAt: timestamp({ withTimezone: true }).notNull(),
    ip: inet(),
    userAgent: text(),
  },
  (table) => [
    unique('legal_acceptances_user_id_document_version_organization_id_key')
      .on(table.userId, table.document, table.version, table.organizationId)
      .nullsNotDistinct(),
    index('legal_acceptances_organization_id_idx').on(table.organizationId),
    check('legal_acceptances_document_check', sql`document in ('terms', 'privacy', 'dpa')`),
    check(
      'legal_acceptances_organization_check',
      sql`(document = 'dpa') = (organization_id is not null)`,
    ),
  ],
);
