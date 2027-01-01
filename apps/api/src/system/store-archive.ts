// What a store's archive holds of each table (DAT-002; P7.6.2). A new tenant table has to be placed
// in one of the lists, which a test checks: a merchant takes along what is theirs, and nothing that
// opens something. Read in the store's own unit of work, as the role that row-level security binds.
import { Inject, Injectable } from '@nestjs/common';
import type { Uuid } from '@sb/core';
import { sql } from 'drizzle-orm';

import { type ArchivedPage, type ArchivedTables, StoreArchive } from '../modules/bulk/index.ts';
import { TenantRepository } from '../runtime/database/tenant-repository.ts';
import { UnitOfWork } from '../runtime/database/unit-of-work.ts';

/** Each table in the archive, with the columns that stay behind: secrets, and where files are kept. */
export const ARCHIVED_TABLES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  articles: [],
  blogs: [],
  cart_lines: [],
  carts: ['token_hash', 'recovery_token_hash'],
  collection_products: [],
  collections: [],
  consent_records: [],
  customer_addresses: [],
  customer_events: ['dedupe_key'],
  customer_segments: [],
  customers: [],
  daily_metrics: [],
  delivery_options: [],
  discount_code_batches: [],
  discount_codes: [],
  discount_customers: [],
  discount_get_targets: [],
  discount_redemptions: [],
  discount_segments: [],
  discount_targets: [],
  discounts: [],
  draft_orders: [],
  email_messages: ['dedupe_key', 'leased_until'],
  form_submissions: ['ip_hash'],
  fulfillment_lines: [],
  fulfillments: [],
  inventory_levels: [],
  inventory_movements: [],
  invoices: [],
  locations: [],
  media: ['storage_key'],
  menu_items: [],
  menus: [],
  metafield_definitions: [],
  metafield_values: [],
  notification_templates: [],
  sender_domains: ['private_key_encrypted', 'private_key_id'],
  order_discount_lines: [],
  order_events: [],
  order_lines: [],
  order_shipping_lines: [],
  order_tax_lines: [],
  orders: ['status_token_hash'],
  pages: [],
  payment_disputes: [],
  payment_provider_configs: ['credentials_encrypted', 'credentials_key_id', 'credentials_hint'],
  policies: [],
  product_media: [],
  product_options: [],
  product_ratings: [],
  product_variants: [],
  products: [],
  redirects: [],
  refund_lines: [],
  refunds: [],
  reviews: [],
  saved_sections: [],
  saved_views: [],
  shipping_rates: [],
  shipping_zones: [],
  store_settings: ['storefront_password_hash'],
  tax_rates: [],
  theme_instances: [],
  theme_revisions: [],
  theme_templates: [],
  transactions: [],
});

/** What the archive leaves out: the platform's own bookkeeping, what expires soon, what opens a door. */
export const TABLES_LEFT_OUT = Object.freeze([
  // The audit log has a file of its own, as its screen exports it.
  'audit_logs',
  // Visits one by one, under pseudonyms; `daily_metrics` has their numbers.
  'analytics_events',
  // What opens the Admin API, and how much it was used.
  'api_token_usage',
  'api_tokens',
  'app_codes',
  'app_installations',
  'app_tokens',
  'bulk_jobs',
  'customer_auth_codes',
  'customer_sessions',
  'inventory_reservations',
  'low_stock_notices',
  'media_storage_usage',
  // What members of staff chose for themselves.
  'notification_preferences',
  'payment_notifications',
  // Attempts to pay; `transactions` has what was paid.
  'payment_sessions',
  'preview_links',
  'product_feeds',
  'review_requests',
  'sample_records',
  'search_index_queue',
  'store_counters',
  // Where the store's programs listen, with what signs for the platform, and what they were sent.
  'webhook_deliveries',
  'webhooks',
] as const);

class StoreTableReader extends TenantRepository {
  async page(name: string, after: Uuid | null, limit: number): Promise<ArchivedPage> {
    const leftOut = ARCHIVED_TABLES[name];
    if (leftOut === undefined) throw new Error(`${name} is not in the archive`);
    const { rows } = await this.tx.execute<{ id: string; row: string }>(sql`
      select t.id, (to_jsonb(t) - ${sql.param(['store_id', ...leftOut])}::text[])::text as row
        from tenant.${sql.identifier(name)} t
       where t.store_id = ${this.storeId} ${after === null ? sql`` : sql`and t.id > ${after}`}
       order by t.id
       limit ${limit}`);
    return {
      // As text: an amount past the numbers of JavaScript is written as it is stored.
      rows: rows.map(({ row }) => row),
      // Verified boundary: the column is a UUID.
      last: rows.length < limit ? null : ((rows.at(-1)?.id ?? null) as Uuid | null),
    };
  }
}

/** Gives the bulk module the tables of every module, which none of them may read of another. */
@Injectable()
export class StoreArchiveTables implements ArchivedTables {
  readonly names = Object.keys(ARCHIVED_TABLES).toSorted();
  readonly #units: UnitOfWork;

  constructor(@Inject(UnitOfWork) units: UnitOfWork, @Inject(StoreArchive) archive: StoreArchive) {
    this.#units = units;
    archive.readFrom(this);
  }

  page(name: string, after: Uuid | null, limit: number): Promise<ArchivedPage> {
    return new StoreTableReader(this.#units.scope).page(name, after, limit);
  }
}
