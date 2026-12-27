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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';
import { organizations, stores } from '../tenancy/index.ts';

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

/** One per store: every store starts trialing (BIL-002), and a paid invoice makes it active (P7-WP2). */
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
    /** Who pays: the store's organization. */
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: text({ enum: SUBSCRIPTION_STATUSES }).notNull(),
    /** Null until the first invoice is paid. */
    billingInterval: text({ enum: BILLING_INTERVALS }),
    trialEndsAt: timestamp({ withTimezone: true }),
    currentPeriodStart: timestamp({ withTimezone: true }),
    currentPeriodEnd: timestamp({ withTimezone: true }),
    /** The day of the month its periods end on, from 1 to 31; shorter months end earlier. */
    anchorDay: integer(),
    cancelAtPeriodEnd: boolean().notNull(),
    /** What the next period changes to; both or neither. */
    nextPlanId: uuid().references(() => plans.id),
    nextInterval: text({ enum: BILLING_INTERVALS }),
    /** When it became `past_due`: the grace period counts from here (BIL-005). */
    pastDueAt: timestamp({ withTimezone: true }),
    /** The last reminder that was sent, and the date it was about, so that each is sent once. */
    lastReminder: text(),
    /** When the worker looks at it next; null when nothing will happen by itself. */
    nextLookAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('subscriptions_plan_id_idx').on(table.planId),
    index('subscriptions_next_plan_id_idx').on(table.nextPlanId),
    index('subscriptions_organization_id_idx').on(table.organizationId),
    // What the worker looks at every few minutes.
    index('subscriptions_next_look_at_idx').on(table.nextLookAt),
    check(
      'subscriptions_status_check',
      sql`status in ('trialing', 'active', 'past_due', 'canceled')`,
    ),
    check(
      'subscriptions_billing_interval_check',
      sql`billing_interval is null or billing_interval in ('month', 'year')`,
    ),
    check(
      'subscriptions_next_check',
      sql`(next_plan_id is null) = (next_interval is null) and (next_interval is null or next_interval in ('month', 'year'))`,
    ),
    check('subscriptions_past_due_check', sql`status <> 'past_due' or past_due_at is not null`),
    check('subscriptions_anchor_day_check', sql`anchor_day between 1 and 31`),
    check(
      'subscriptions_period_check',
      sql`status <> 'active' or (billing_interval is not null and current_period_start is not null and current_period_end > current_period_start and anchor_day is not null)`,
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

export const BILLING_INVOICE_KINDS = ['start', 'renewal', 'upgrade', 'interval'] as const;

export const BILLING_INVOICE_STATUSES = ['open', 'paid', 'void'] as const;

export const BILLING_PAYMENT_STATUSES = ['open', 'taking', 'paid', 'failed'] as const;

/** Whom an organization's invoices are made out to (BIL-004). */
export const billingDetails = platformSchema.table(
  'billing_details',
  {
    organizationId: uuid()
      .primaryKey()
      .references(() => organizations.id),
    legalName: text().notNull(),
    email: text().notNull(),
    taxId: text().notNull(),
    address: text().notNull(),
    countryCode: text().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [check('billing_details_country_code_check', sql`country_code ~ '^[A-Z]{2}$'`)],
);

/** The number of the platform's next invoice: one row, locked while an invoice is made. */
export const billingCounters = platformSchema.table('billing_counters', {
  key: text().primaryKey(),
  value: bigint({ mode: 'number' }).notNull(),
});

/**
 * What the platform asks a store to pay (BIL-004). Kept as a record of business: never deleted, and
 * after it is made only its state changes, and the period of one that is paid late.
 */
export const billingInvoices = platformSchema.table(
  'billing_invoices',
  {
    id: uuid().primaryKey(),
    number: bigint({ mode: 'number' }).notNull().unique('billing_invoices_number_key'),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    storeId: uuid()
      .notNull()
      .references(() => stores.id),
    kind: text({ enum: BILLING_INVOICE_KINDS }).notNull(),
    status: text({ enum: BILLING_INVOICE_STATUSES }).notNull(),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    planName: text().notNull(),
    interval: text({ enum: BILLING_INTERVALS }).notNull(),
    periodStart: timestamp({ withTimezone: true }).notNull(),
    periodEnd: timestamp({ withTimezone: true }).notNull(),
    currencyCode: text().notNull(),
    subtotalAmount: bigint({ mode: 'number' }).notNull(),
    /** A percentage as it is printed, such as `10`; null without tax. */
    taxPercent: text(),
    taxAmount: bigint({ mode: 'number' }).notNull(),
    totalAmount: bigint({ mode: 'number' }).notNull(),
    creditAmount: bigint({ mode: 'number' }).notNull(),
    dueAmount: bigint({ mode: 'number' }).notNull(),
    /** Both sides as they were: `name`, `email`, `taxId`, `address`, `countryCode`. */
    buyer: jsonb().notNull(),
    seller: jsonb().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull(),
    dueAt: timestamp({ withTimezone: true }).notNull(),
    paidAt: timestamp({ withTimezone: true }),
    voidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('billing_invoices_store_id_issued_at_idx').on(table.storeId, table.issuedAt, table.id),
    index('billing_invoices_organization_id_idx').on(table.organizationId),
    index('billing_invoices_plan_id_idx').on(table.planId),
    // A store has one thing to pay at a time.
    uniqueIndex('billing_invoices_open_key')
      .on(table.storeId)
      .where(sql`status = 'open'`),
    index('billing_invoices_due_at_idx')
      .on(table.dueAt)
      .where(sql`status = 'open'`),
    check('billing_invoices_kind_check', sql`kind in ('start', 'renewal', 'upgrade', 'interval')`),
    check('billing_invoices_status_check', sql`status in ('open', 'paid', 'void')`),
    check('billing_invoices_interval_check', sql`"interval" in ('month', 'year')`),
    check('billing_invoices_paid_check', sql`(status = 'paid') = (paid_at is not null)`),
    check(
      'billing_invoices_amounts_check',
      sql`subtotal_amount >= 0 and tax_amount >= 0 and credit_amount >= 0 and due_amount >= 0 and total_amount = subtotal_amount + tax_amount and total_amount = credit_amount + due_amount`,
    ),
  ],
);

/** A payment page at the bank, opened for an invoice (P7.2.2). No card data, ever. */
export const billingPayments = platformSchema.table(
  'billing_payments',
  {
    id: uuid().primaryKey(),
    invoiceId: uuid()
      .notNull()
      .references(() => billingInvoices.id),
    storeId: uuid()
      .notNull()
      .references(() => stores.id),
    provider: text().notNull(),
    ref: text().notNull(),
    status: text({ enum: BILLING_PAYMENT_STATUSES }).notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('billing_payments_provider_ref_key').on(table.provider, table.ref),
    index('billing_payments_invoice_id_idx').on(table.invoiceId),
    index('billing_payments_store_id_idx').on(table.storeId),
    index('billing_payments_unsettled_idx')
      .on(table.createdAt)
      .where(sql`status in ('open', 'taking')`),
    // One payment of an invoice is taken at a time.
    uniqueIndex('billing_payments_taking_key')
      .on(table.invoiceId)
      .where(sql`status = 'taking'`),
    check('billing_payments_status_check', sql`status in ('open', 'taking', 'paid', 'failed')`),
    check('billing_payments_amount_check', sql`amount > 0`),
  ],
);

/** What an organization has with the platform: each entry changes the balance, none is changed. */
export const billingCredits = platformSchema.table(
  'billing_credits',
  {
    id: uuid().primaryKey(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    /** Below zero when credit is used. */
    amount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    reason: text().notNull(),
    invoiceId: uuid().references(() => billingInvoices.id),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('billing_credits_organization_id_idx').on(table.organizationId),
    index('billing_credits_invoice_id_idx').on(table.invoiceId),
    check('billing_credits_amount_check', sql`amount <> 0`),
  ],
);
