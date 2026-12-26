// Tables of the analytics module (data model §9; ANL-001, ANL-003; ADR-017): what visitors did, kept
// for a time, and what each day adds up to, kept for good. An event names a visitor only by a
// pseudonym that changes every day (security §10), never by an address or a customer. Sales are not
// here: they are read from the orders themselves. Timestamps have no database default.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { partitionedTenantTable, tenantTable } from '../../tenant-table.ts';

export const ANALYTICS_EVENT_TYPES = [
  'page_view',
  'product_view',
  'add_to_cart',
  'checkout_started',
  'purchase',
] as const;

export const ANALYTICS_DEVICES = ['desktop', 'mobile', 'tablet'] as const;

/** One thing a visitor did; append-only, by month. */
export const analyticsEvents = partitionedTenantTable(
  'analytics_events',
  {
    type: text({ enum: ANALYTICS_EVENT_TYPES }).notNull(),
    sessionId: uuid().notNull(),
    /** A pseudonym of one visitor in one store on one day; null for an order, which has none. */
    visitorId: text(),
    path: text().notNull(),
    /** Where the session came from: a campaign's source, a site, or `direct`. */
    source: text().notNull(),
    medium: text(),
    campaign: text(),
    /** The rest of the campaign's parameters. */
    utm: jsonb(),
    productId: uuid(),
    cartId: uuid(),
    orderId: uuid(),
    device: text({ enum: ANALYTICS_DEVICES }),
  },
  (table) => [
    index('analytics_events_store_id_occurred_at_idx').on(table.storeId, table.occurredAt),
    check(
      'analytics_events_type_check',
      sql`type in ('page_view', 'product_view', 'add_to_cart', 'checkout_started', 'purchase')`,
    ),
    check('analytics_events_device_check', sql`device in ('desktop', 'mobile', 'tablet')`),
  ],
);

export const DAILY_METRICS = [
  'visitors',
  'sessions',
  'page_views',
  'product_sessions',
  'cart_sessions',
  'checkout_sessions',
  'purchase_sessions',
  'source_sessions',
] as const;

/** What the events of one day in the store's time zone add up to. */
export const dailyMetrics = tenantTable(
  'daily_metrics',
  {
    date: date({ mode: 'string' }).notNull(),
    metric: text({ enum: DAILY_METRICS }).notNull(),
    /** What it is counted by, such as a source; empty for the whole store. */
    dimension: text().notNull(),
    value: bigint({ mode: 'number' }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('daily_metrics_store_id_metric_date_dimension_key').on(
      table.storeId,
      table.metric,
      table.date,
      table.dimension,
    ),
    check(
      'daily_metrics_metric_check',
      sql`metric in ('visitors', 'sessions', 'page_views', 'product_sessions', 'cart_sessions', 'checkout_sessions', 'purchase_sessions', 'source_sessions')`,
    ),
    check('daily_metrics_value_check', sql`value >= 0`),
  ],
);

/**
 * What visitors chose about being measured (SFR-011), as proof of it: under an identifier the
 * browser made at random and keeps with the choice. Append-only but for the nightly removal of
 * records past their retention (security §9).
 */
export const consentRecords = tenantTable(
  'consent_records',
  {
    consentId: uuid().notNull(),
    analytics: boolean().notNull(),
    marketing: boolean().notNull(),
    /** Whether the law where the visitor is wants consent first. */
    region: text({ enum: ['opt_in', 'opt_out'] }).notNull(),
    /** Of the question they were asked. */
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('consent_records_store_id_created_at_idx').on(table.storeId, table.createdAt),
    check('consent_records_region_check', sql`region in ('opt_in', 'opt_out')`),
  ],
);
