// Tables of the catalog module's products (data model §4; CAT-001 to CAT-003, CAT-009): products,
// their options, variants and media. Every reference between them carries the store (composite
// foreign keys, data model §1.3). Timestamps have no database default: the writer sets them from
// its injected clock (engineering standards §3). Collections (CAT-004, CAT-005) arrived with
// P2-WP4.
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
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { citext } from '../columns.ts';
import { media } from '../media/index.ts';

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;

/** What a sale does when a tracked variant has no stock left (commerce flows §6). */
export const INVENTORY_POLICIES = ['deny', 'continue'] as const;

export const products = tenantTable(
  'products',
  {
    title: text().notNull(),
    /** The product's address in the storefront: unique in the store among products not deleted. */
    handle: citext().notNull(),
    /** Sanitized when written (security §6.1): only the rich-text allow-list is ever stored. */
    descriptionHtml: text().notNull().default(''),
    status: text({ enum: PRODUCT_STATUSES }).notNull(),
    vendor: text(),
    productType: text(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    seoTitle: text(),
    seoDescription: text(),
    /** When the product first became active; kept when it is archived or set back to draft. */
    publishedAt: timestamp({ withTimezone: true }),
    /** When a draft becomes active by itself (CAT-012); null for not. */
    publishAt: timestamp({ withTimezone: true }),
    /** The alternate template it is shown with (P5-WP6); null for the usual one. */
    templateSuffix: text(),
    version: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    /** Soft delete: orders keep referring to the product (data model §1.4). */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('products_store_id_handle_key')
      .on(table.storeId, table.handle)
      .where(sql`deleted_at is null`),
    // The list's sorts (API design §6.1; data model §1.5).
    index('products_store_id_updated_at_id_idx')
      .on(table.storeId, table.updatedAt, table.id)
      .where(sql`deleted_at is null`),
    index('products_store_id_created_at_id_idx')
      .on(table.storeId, table.createdAt, table.id)
      .where(sql`deleted_at is null`),
    index('products_store_id_title_id_idx')
      .on(table.storeId, table.title, table.id)
      .where(sql`deleted_at is null`),
    // No GIN index for tags or title search: under forced row-level security only leakproof
    // operators become index conditions, and `@>` and `ILIKE` are not. Those filters read the
    // store's rows through the sort index instead (data model §1.5).
    // The drafts that are due, looked for in every store every ten minutes.
    index('products_store_id_publish_at_idx')
      .on(table.storeId, table.publishAt)
      .where(sql`publish_at is not null and deleted_at is null`),
    check('products_status_check', sql`status in ('draft', 'active', 'archived')`),
    check('products_publish_at_check', sql`publish_at is null or status = 'draft'`),
    check('products_version_check', sql`version >= 1`),
  ],
);

export const productOptions = tenantTable(
  'product_options',
  {
    productId: uuid().notNull(),
    name: text().notNull(),
    /** 1 to 3: a product has at most three options (CAT-002). */
    position: integer().notNull(),
    values: text().array().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'product_options_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }).onDelete('cascade'),
    unique('product_options_store_id_product_id_position_key').on(
      table.storeId,
      table.productId,
      table.position,
    ),
    check('product_options_position_check', sql`position between 1 and 3`),
    check('product_options_values_check', sql`cardinality(values) >= 1`),
  ],
);

export const productVariants = tenantTable(
  'product_variants',
  {
    productId: uuid().notNull(),
    /** The option values joined, or `Default` for a product without options. */
    title: text().notNull(),
    /** One value per option, in the options' order; empty for a product without options. */
    optionValues: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    position: integer().notNull(),
    sku: text(),
    barcode: text(),
    /** Minor units of the store's currency (data model §1.4). */
    priceAmount: bigint({ mode: 'number' }).notNull(),
    compareAtAmount: bigint({ mode: 'number' }),
    costAmount: bigint({ mode: 'number' }),
    isTaxable: boolean().notNull().default(true),
    requiresShipping: boolean().notNull().default(true),
    weightGrams: integer(),
    inventoryTracked: boolean().notNull().default(true),
    inventoryPolicy: text({ enum: INVENTORY_POLICIES }).notNull().default('deny'),
    lowStockThreshold: integer(),
    /** The variant's image: one of its product's media. */
    mediaId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    /** Soft delete: orders keep referring to a variant that left its product. */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'product_variants_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }),
    foreignKey({
      name: 'product_variants_media_fk',
      columns: [table.storeId, table.mediaId],
      foreignColumns: [media.storeId, media.id],
    }),
    uniqueIndex('product_variants_store_id_product_id_option_values_key')
      .on(table.storeId, table.productId, table.optionValues)
      .where(sql`deleted_at is null`),
    index('product_variants_store_id_product_id_position_idx')
      .on(table.storeId, table.productId, table.position)
      .where(sql`deleted_at is null`),
    index('product_variants_store_id_sku_idx')
      .on(table.storeId, table.sku)
      .where(sql`deleted_at is null and sku is not null`),
    index('product_variants_store_id_media_id_idx')
      .on(table.storeId, table.mediaId)
      .where(sql`media_id is not null`),
    check('product_variants_position_check', sql`position >= 1`),
    check(
      'product_variants_amounts_check',
      sql`price_amount >= 0 and (compare_at_amount is null or compare_at_amount >= 0) and (cost_amount is null or cost_amount >= 0)`,
    ),
    check('product_variants_weight_grams_check', sql`weight_grams is null or weight_grams >= 0`),
    check(
      'product_variants_low_stock_threshold_check',
      sql`low_stock_threshold is null or low_stock_threshold >= 0`,
    ),
    check('product_variants_inventory_policy_check', sql`inventory_policy in ('deny', 'continue')`),
  ],
);

export const productMedia = tenantTable(
  'product_media',
  {
    productId: uuid().notNull(),
    mediaId: uuid().notNull(),
    /** 1 for the featured image, then in the merchant's order. */
    position: integer().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'product_media_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'product_media_media_fk',
      columns: [table.storeId, table.mediaId],
      foreignColumns: [media.storeId, media.id],
    }),
    unique('product_media_store_id_product_id_media_id_key').on(
      table.storeId,
      table.productId,
      table.mediaId,
    ),
    // Where a media file is used, when it is deleted (MED-003).
    index('product_media_store_id_media_id_idx').on(table.storeId, table.mediaId),
    check('product_media_position_check', sql`position >= 1`),
  ],
);

export const COLLECTION_KINDS = ['manual', 'automated'] as const;
export const COLLECTION_RULES_MATCH = ['all', 'any'] as const;
/** `manual` is the merchant's order, which only manual collections have. */
export const COLLECTION_SORT_ORDERS = [
  'manual',
  'title_asc',
  'title_desc',
  'price_asc',
  'price_desc',
  'created_desc',
  'created_asc',
] as const;
/** How a product is in a collection: picked by the merchant, or matched by the rules. */
export const COLLECTION_MEMBERSHIP_SOURCES = ['manual', 'rule'] as const;

export const collections = tenantTable(
  'collections',
  {
    title: text().notNull(),
    /** The collection's address in the storefront: unique in the store. */
    handle: citext().notNull(),
    /** Sanitized when written (security §6.1). */
    descriptionHtml: text().notNull().default(''),
    kind: text({ enum: COLLECTION_KINDS }).notNull(),
    /** The rules of an automated collection, as the contract's `CollectionRule`; `[]` otherwise. */
    rules: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    rulesMatch: text({ enum: COLLECTION_RULES_MATCH }).notNull().default('all'),
    sortOrder: text({ enum: COLLECTION_SORT_ORDERS }).notNull(),
    imageMediaId: uuid(),
    seoTitle: text(),
    seoDescription: text(),
    /** When it was last published; `null` while unpublished. */
    publishedAt: timestamp({ withTimezone: true }),
    /** The alternate template it is shown with (P5-WP6); null for the usual one. */
    templateSuffix: text(),
    /** Moves with every change of the rules; 0 for a manual collection. */
    rulesRevision: integer().notNull().default(0),
    /** The rules revision the rule membership was matched to; behind it, the worker rebuilds. */
    membershipRevision: integer().notNull().default(0),
    version: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'collections_image_media_fk',
      columns: [table.storeId, table.imageMediaId],
      foreignColumns: [media.storeId, media.id],
    }),
    unique('collections_store_id_handle_key').on(table.storeId, table.handle),
    // The list's sorts (API design §6.1).
    index('collections_store_id_updated_at_id_idx').on(table.storeId, table.updatedAt, table.id),
    index('collections_store_id_created_at_id_idx').on(table.storeId, table.createdAt, table.id),
    index('collections_store_id_title_id_idx').on(table.storeId, table.title, table.id),
    // Where a media file is used, when it is deleted (MED-003).
    index('collections_store_id_image_media_id_idx')
      .on(table.storeId, table.imageMediaId)
      .where(sql`image_media_id is not null`),
    check('collections_kind_check', sql`kind in ('manual', 'automated')`),
    check('collections_rules_match_check', sql`rules_match in ('all', 'any')`),
    check(
      'collections_sort_order_check',
      sql`sort_order in ('manual', 'title_asc', 'title_desc', 'price_asc', 'price_desc', 'created_desc', 'created_asc')`,
    ),
    check(
      'collections_rules_check',
      sql`jsonb_typeof(rules) = 'array' and (kind = 'automated' or rules = '[]'::jsonb)`,
    ),
    check('collections_manual_order_check', sql`kind = 'manual' or sort_order <> 'manual'`),
    check(
      'collections_revisions_check',
      sql`membership_revision >= 0 and membership_revision <= rules_revision`,
    ),
    check('collections_version_check', sql`version >= 1`),
  ],
);

export const collectionProducts = tenantTable(
  'collection_products',
  {
    collectionId: uuid().notNull(),
    productId: uuid().notNull(),
    source: text({ enum: COLLECTION_MEMBERSHIP_SOURCES }).notNull(),
    /** The merchant's order, from 1, for picked products; `null` for matched ones. */
    position: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'collection_products_collection_fk',
      columns: [table.storeId, table.collectionId],
      foreignColumns: [collections.storeId, collections.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'collection_products_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }),
    unique('collection_products_store_id_collection_id_product_id_key').on(
      table.storeId,
      table.collectionId,
      table.productId,
    ),
    // The collections of a product: membership changes and the product list's filter.
    index('collection_products_store_id_product_id_idx').on(table.storeId, table.productId),
    check('collection_products_source_check', sql`source in ('manual', 'rule')`),
    check(
      'collection_products_position_check',
      sql`(source = 'manual') = (position is not null) and (position is null or position >= 1)`,
    ),
  ],
);

/**
 * The sample products and collections of a new store (P5-WP9), so that removing them takes exactly
 * those: each row names one or the other, and goes when it goes.
 */
export const sampleRecords = tenantTable(
  'sample_records',
  {
    productId: uuid(),
    collectionId: uuid(),
  },
  (table) => [
    foreignKey({
      name: 'sample_records_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'sample_records_collection_fk',
      columns: [table.storeId, table.collectionId],
      foreignColumns: [collections.storeId, collections.id],
    }).onDelete('cascade'),
    unique('sample_records_store_id_product_id_key').on(table.storeId, table.productId),
    unique('sample_records_store_id_collection_id_key').on(table.storeId, table.collectionId),
    check('sample_records_one_check', sql`(product_id is null) <> (collection_id is null)`),
  ],
);
