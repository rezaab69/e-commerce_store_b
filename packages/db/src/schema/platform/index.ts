// Tables of the platform module (data model §3): feature flags (PLT-005), platform staff, and what
// the platform console keeps (P7-WP4): its sessions, visits to stores, abuse reports, daily metrics.
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  inet,
  jsonb,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext } from '../columns.ts';
import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';
import { stores } from '../tenancy/index.ts';

export const ANNOUNCEMENT_TONES = ['info', 'warning'] as const;

/** The emails that help a new store along, in the order they come. */
export const ONBOARDING_STEPS = ['welcome', 'first_product', 'launch', 'first_order'] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const ABUSE_CATEGORIES = [
  'fraud',
  'counterfeit',
  'intellectual_property',
  'prohibited_goods',
  'illegal_content',
  'phishing',
  'spam',
  'other',
] as const;

/** `signal`: found by the platform itself (security §14). */
export const ABUSE_SOURCES = ['staff', 'public', 'signal'] as const;

export const ABUSE_STATUSES = ['open', 'reviewing', 'resolved'] as const;

export const ABUSE_OUTCOMES = ['dismissed', 'warned', 'suspended', 'closed'] as const;

export const PLATFORM_STAFF_ROLES = ['support', 'finance', 'trust_safety', 'admin'] as const;

/**
 * A switch for unfinished work (system architecture §14). Off while `enabled` is false; otherwise
 * on for the audiences of `rules` (stores, a percentage of stores, platform staff), or for
 * everyone when `rules` is null. The platform module checks the rules' shape when it writes them.
 */
export const featureFlags = platformSchema.table(
  'feature_flags',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    key: text().notNull().unique('feature_flags_key_key'),
    description: text().notNull(),
    enabled: boolean().notNull(),
    rules: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [
    check('feature_flags_key_check', sql`key ~ '^[a-z][a-z0-9_.-]{1,63}$'`),
    check('feature_flags_rules_check', sql`rules is null or jsonb_typeof(rules) = 'object'`),
  ],
);

/** The people who operate the platform; created by the platform CLI (P1-WP9). */
export const platformStaff = platformSchema.table(
  'platform_staff',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
      .unique('platform_staff_user_id_key'),
    role: text({ enum: PLATFORM_STAFF_ROLES }).notNull(),
    isActive: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [
    check(
      'platform_staff_role_check',
      sql`role in ('support', 'finance', 'trust_safety', 'admin')`,
    ),
  ],
);

/**
 * Sessions of the platform console (security §13): apart from those of the admin, short, and always
 * with the second factor. A session with `pending_until` waits for it and opens nothing.
 */
export const staffSessions = platformSchema.table(
  'staff_sessions',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the 256-bit token in the cookie. */
    tokenHash: text().notNull().unique('staff_sessions_token_hash_key'),
    ip: inet(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    pendingUntil: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('staff_sessions_user_id_idx').on(table.userId),
    index('staff_sessions_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * A staff member's visit to a store's admin (PLT-002): why, for how long, and whether it may change
 * anything. The admin exchanges the code, once and within a minute, for a session that ends with it.
 */
export const impersonations = platformSchema.table(
  'impersonations',
  {
    id: uuid().primaryKey(),
    staffUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    reason: text().notNull(),
    /** May change things, not only look. */
    elevated: boolean().notNull(),
    codeHash: text().notNull().unique('impersonations_code_hash_key'),
    codeExpiresAt: timestamp({ withTimezone: true }).notNull(),
    codeUsedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('impersonations_store_id_idx').on(table.storeId, table.createdAt.desc()),
    index('impersonations_staff_user_id_idx').on(table.staffUserId, table.createdAt.desc()),
    check('impersonations_reason_check', sql`length(reason) between 1 and 500`),
    check('impersonations_expires_at_check', sql`expires_at <= created_at + interval '60 minutes'`),
  ],
);

/** What somebody reported about a store, and what became of it (PLT-003; security §14). */
export const abuseReports = platformSchema.table(
  'abuse_reports',
  {
    id: uuid().primaryKey(),
    /** Null when the address reported is no store's, or its store is gone. */
    storeId: uuid().references(() => stores.id, { onDelete: 'set null' }),
    category: text({ enum: ABUSE_CATEGORIES }).notNull(),
    /** The address of the page or product, as reported. */
    url: text().notNull(),
    details: text().notNull(),
    /** Null for an anonymous report. */
    reporterEmail: text(),
    source: text({ enum: ABUSE_SOURCES }).notNull().default('staff'),
    /** What a signal is about: the same is reported once. */
    signalKey: text().unique('abuse_reports_signal_key_key'),
    /** The staff member who entered it; null when nobody did. */
    filedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    status: text({ enum: ABUSE_STATUSES }).notNull(),
    assignedTo: uuid().references(() => users.id, { onDelete: 'set null' }),
    outcome: text({ enum: ABUSE_OUTCOMES }),
    /** Why, for the staff alone. */
    resolution: text(),
    resolvedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('abuse_reports_status_created_at_idx').on(table.status, table.createdAt, table.id),
    index('abuse_reports_store_id_idx').on(table.storeId),
    check(
      'abuse_reports_category_check',
      sql`category in ('fraud', 'counterfeit', 'intellectual_property', 'prohibited_goods', 'illegal_content', 'phishing', 'spam', 'other')`,
    ),
    check(
      'abuse_reports_source_check',
      sql`source in ('staff', 'public', 'signal') and (source = 'signal') = (signal_key is not null)`,
    ),
    check('abuse_reports_status_check', sql`status in ('open', 'reviewing', 'resolved')`),
    check(
      'abuse_reports_outcome_check',
      sql`outcome in ('dismissed', 'warned', 'suspended', 'closed')`,
    ),
    check(
      'abuse_reports_resolved_check',
      sql`(status = 'resolved') = (outcome is not null and resolution is not null and resolved_at is not null)`,
    ),
  ],
);

/**
 * The platform's figures by day (PLT-007), written by the worker, which alone sees every store. The
 * API reads totals here and never the orders of all stores.
 */
export const platformDailyMetrics = platformSchema.table(
  'daily_metrics',
  {
    day: date({ mode: 'string' }).notNull(),
    metric: text().notNull(),
    /** The currency of an amount; empty for a count. */
    currencyCode: text().notNull(),
    /** A count, or minor units of the currency. */
    value: bigint({ mode: 'number' }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'daily_metrics_pkey',
      columns: [table.day, table.metric, table.currencyCode],
    }),
    check('daily_metrics_currency_code_check', sql`currency_code ~ '^([A-Z]{3})?$'`),
  ],
);

/** What the platform tells everybody who runs a store (PLT-008). */
export const announcements = platformSchema.table(
  'announcements',
  {
    id: uuid().primaryKey(),
    tone: text({ enum: ANNOUNCEMENT_TONES }).notNull(),
    /** A title and a text per language; `en` is always there. The contract has the shape. */
    texts: jsonb().notNull(),
    url: text(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    /** Null: until somebody ends it. */
    endsAt: timestamp({ withTimezone: true }),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('announcements_created_at_idx').on(table.createdAt, table.id),
    check('announcements_tone_check', sql`tone in ('info', 'warning')`),
    check('announcements_texts_check', sql`jsonb_typeof(texts -> 'en') = 'object'`),
  ],
);

/**
 * The onboarding emails that were decided on (P7.9.2), one of a kind for each store. Only the
 * worker's system role reads or writes them.
 */
export const onboardingEmails = platformSchema.table(
  'onboarding_emails',
  {
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    step: text({ enum: ONBOARDING_STEPS }).notNull(),
    queuedAt: timestamp({ withTimezone: true }).notNull(),
    /** Null while it waits, and when it was of no use any more. */
    sentAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'onboarding_emails_pkey', columns: [table.storeId, table.step] }),
    check(
      'onboarding_emails_step_check',
      sql`step in ('welcome', 'first_product', 'launch', 'first_order')`,
    ),
  ],
);

/**
 * Who asked to be let in while sign-up is by invitation (P7.10.2), and who was. The address is that
 * of somebody who has no account yet.
 */
export const waitlist = platformSchema.table(
  'waitlist',
  {
    id: uuid().primaryKey(),
    /** `pii`. */
    email: citext().notNull(),
    locale: text().notNull(),
    askedAt: timestamp({ withTimezone: true }).notNull(),
    /** Null while they wait. */
    invitedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('waitlist_email_key').on(table.email),
    index('waitlist_waiting_idx')
      .on(table.askedAt, table.id)
      .where(sql`invited_at IS NULL`),
  ],
);
