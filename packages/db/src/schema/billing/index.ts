// Tables of the billing module (data model §3): the plan catalog, each store's subscription and
// the platform's entitlement overrides for a store. Entitlement values are checked against the
// vocabulary of @sb/contracts by the module that writes them; the database keeps them as JSON.
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';
import { stores } from '../tenancy/index.ts';

export const PLAN_VISIBILITIES = ['public', 'hidden', 'legacy'] as const;

export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'canceled'] as const;

export const BILLING_INTERVALS = ['month', 'year'] as const;

/** A plan version: a change of price or entitlements is a new version of the same code (P7). */
export const plans = platformSchema.table(
  'plans',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    code: text().notNull(),
    name: text().notNull(),
    version: integer().notNull(),
    /** In minor units of `currency_code`. */
    priceMonthlyAmount: bigint({ mode: 'number' }).notNull(),
    priceAnnualAmount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    /** Every key of the entitlement vocabulary with its value (`Entitlements` of the contracts). */
    entitlements: jsonb().notNull(),
    visibility: text({ enum: PLAN_VISIBILITIES }).notNull(),
    /** The plan's identifiers at the billing provider (P7-WP2). */
    providerRefs: jsonb().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('plans_code_version_key').on(table.code, table.version),
    check('plans_visibility_check', sql`visibility in ('public', 'hidden', 'legacy')`),
    check('plans_version_check', sql`version >= 1`),
    check('plans_price_check', sql`price_monthly_amount >= 0 and price_annual_amount >= 0`),
    check('plans_currency_code_check', sql`currency_code ~ '^[A-Z]{3}$'`),
    check('plans_entitlements_check', sql`jsonb_typeof(entitlements) = 'object'`),
  ],
);

/** One per store: every store starts trialing (BIL-002); billing changes it from P7. */
export const subscriptions = platformSchema.table(
  'subscriptions',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' })
      .unique('subscriptions_store_id_key'),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: text({ enum: SUBSCRIPTION_STATUSES }).notNull(),
    /** Null until the merchant chooses an interval when subscribing (P7). */
    billingInterval: text({ enum: BILLING_INTERVALS }),
    trialEndsAt: timestamp({ withTimezone: true }),
    currentPeriodEnd: timestamp({ withTimezone: true }),
    cancelAtPeriodEnd: boolean().notNull(),
    provider: text(),
    providerCustomerRef: text(),
    providerSubscriptionRef: text(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('subscriptions_plan_id_idx').on(table.planId),
    check(
      'subscriptions_status_check',
      sql`status in ('trialing', 'active', 'past_due', 'canceled')`,
    ),
    check(
      'subscriptions_billing_interval_check',
      sql`billing_interval is null or billing_interval in ('month', 'year')`,
    ),
  ],
);

/** Platform staff's exceptions to a store's plan, each with its reason (PLT-004). */
export const entitlementOverrides = platformSchema.table(
  'entitlement_overrides',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid()
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    key: text().notNull(),
    value: jsonb().notNull(),
    reason: text().notNull(),
    /** Null: until removed. An expired override no longer applies. */
    expiresAt: timestamp({ withTimezone: true }),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('entitlement_overrides_store_id_key_key').on(table.storeId, table.key),
    check('entitlement_overrides_reason_check', sql`length(reason) > 0`),
  ],
);
