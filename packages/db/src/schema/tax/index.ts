// The table of the tax module (data model §7; commerce flows §10; TAX-002): the rates a merchant
// charges by destination. Whether prices include tax and whether shipping is taxed are columns of
// `store_settings`. Timestamps have no database default: the writer sets them from its clock.
import { sql } from 'drizzle-orm';
import { check, numeric, text, timestamp, unique } from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

export const taxRates = tenantTable(
  'tax_rates',
  {
    /** ISO 3166-1 alpha-2. */
    countryCode: text().notNull(),
    /** The region it is charged in, by its ISO 3166-2 part; empty for the whole country. */
    regionCode: text().notNull(),
    /** What the tax is called on a receipt, such as `VAT`. */
    name: text().notNull(),
    /** A fraction: 0.200000 is 20%. */
    rate: numeric({ precision: 9, scale: 6 }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('tax_rates_store_id_country_region_name_key').on(
      table.storeId,
      table.countryCode,
      table.regionCode,
      table.name,
    ),
    check('tax_rates_country_code_check', sql`country_code ~ '^[A-Z]{2}$'`),
    check('tax_rates_rate_check', sql`rate >= 0 AND rate <= 1`),
  ],
);
