// Tables of the shipping module (data model §7; commerce flows §11; FUL-001): the zones a store
// ships to and the rates of each. A country belongs to at most one zone of a store, which the
// module keeps under a lock of the store; no constraint spans the arrays of several rows.
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

/** What a rate depends on: nothing, the value of the goods, or their weight. */
export const SHIPPING_RATE_KINDS = ['flat', 'price_based', 'weight_based'] as const;

export const shippingZones = tenantTable(
  'shipping_zones',
  {
    name: text().notNull(),
    /** ISO 3166-1 alpha-2. */
    countries: text().array().notNull(),
    /** The regions shipped to, by country, as `{"US": ["CA"]}`; all of a country not named. */
    regions: jsonb().$type<Readonly<Record<string, readonly string[]>>>().notNull(),
    position: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('shipping_zones_store_id_position_idx').on(table.storeId, table.position),
    check('shipping_zones_countries_check', sql`cardinality(countries) >= 1`),
    check('shipping_zones_regions_check', sql`jsonb_typeof(regions) = 'object'`),
  ],
);

export const shippingRates = tenantTable(
  'shipping_rates',
  {
    zoneId: uuid().notNull(),
    name: text().notNull(),
    kind: text({ enum: SHIPPING_RATE_KINDS }).notNull(),
    /** In minor units of the store's currency; zero is free shipping. */
    amount: bigint({ mode: 'number' }).notNull(),
    /** From this value on: minor units or grams, by `kind`. Null on a flat rate. */
    minValue: bigint({ mode: 'number' }),
    /** Below this value; null without a limit. */
    maxValue: bigint({ mode: 'number' }),
    /** What the shopper reads, such as `2–4 working days`; empty when not given. */
    deliveryEstimate: text().notNull(),
    isActive: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'shipping_rates_zone_fk',
      columns: [table.storeId, table.zoneId],
      foreignColumns: [shippingZones.storeId, shippingZones.id],
    }).onDelete('cascade'),
    index('shipping_rates_store_id_zone_id_idx').on(table.storeId, table.zoneId),
    check('shipping_rates_kind_check', sql`kind IN ('flat', 'price_based', 'weight_based')`),
    check('shipping_rates_amount_check', sql`amount >= 0`),
    check(
      'shipping_rates_range_check',
      sql`CASE WHEN kind = 'flat' THEN min_value IS NULL AND max_value IS NULL
          ELSE min_value IS NOT NULL AND min_value >= 0 AND (max_value IS NULL OR max_value > min_value) END`,
    ),
  ],
);

/** Ways to get an order without a parcel (FUL-004). */
export const LOCAL_DELIVERY_KINDS = ['pickup', 'local_delivery'] as const;

/** A place to collect orders from, or an area the merchant brings them to. */
export const deliveryOptions = tenantTable(
  'delivery_options',
  {
    kind: text({ enum: LOCAL_DELIVERY_KINDS }).notNull(),
    name: text().notNull(),
    /** In minor units of the store's currency; zero is free. */
    amount: bigint({ mode: 'number' }).notNull(),
    /** Where and when to collect it, or how it is brought: for the shopper, before and after. */
    instructions: text().notNull(),
    /** The area a delivery goes to; all empty for a pickup, which is offered everywhere. */
    countryCode: text().notNull(),
    regionCode: text().notNull(),
    /** Names of cities; empty for all of the region. */
    cities: text().array().notNull(),
    /** What postal codes begin with; empty for all. */
    postalPrefixes: text().array().notNull(),
    /** Goods worth this much, in minor units; zero for any. */
    minOrderAmount: bigint({ mode: 'number' }).notNull(),
    isActive: boolean().notNull(),
    position: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('delivery_options_store_id_position_idx').on(table.storeId, table.position),
    check('delivery_options_kind_check', sql`kind in ('pickup', 'local_delivery')`),
    check('delivery_options_amounts_check', sql`amount >= 0 and min_order_amount >= 0`),
    check('delivery_options_area_check', sql`(kind = 'pickup') = (country_code = '')`),
  ],
);
