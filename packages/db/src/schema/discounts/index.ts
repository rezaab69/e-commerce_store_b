// Tables of the discounts module (data model §7; commerce flows §9): a store's discounts, by code
// and automatic, the products or collections one applies to, whom it is for, and who has used one. A target names its
// product or collection without a foreign key: those belong to the catalog, and one that is gone
// matches nothing. A redemption is written when a payment is about to be made and deleted when
// that payment comes to nothing; `used_count` always equals the discount's redemptions, and is
// changed only together with them, under the discount's row lock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext } from '../columns.ts';
import { tenantTable } from '../../tenant-table.ts';
import { customers, customerSegments } from '../customers/index.ts';
import { orders } from '../orders/index.ts';

export const DISCOUNT_KINDS = [
  'percentage',
  'fixed_amount',
  'free_shipping',
  'buy_x_get_y',
] as const;
/** What a discount can combine with, by where it applies (DSC-005). */
export const DISCOUNT_CLASSES = ['product', 'order', 'shipping'] as const;
export const DISCOUNT_ELIGIBILITIES = ['everyone', 'segments', 'customers'] as const;
export const DISCOUNT_SCOPES = ['order', 'products', 'collections'] as const;
export const DISCOUNT_STATUSES = ['active', 'disabled'] as const;
export const DISCOUNT_TARGET_TYPES = ['product', 'collection'] as const;

export const discounts = tenantTable(
  'discounts',
  {
    /** What the shopper enters, in any case; null on an automatic discount (DSC-003). */
    code: citext(),
    /** Given by the codes of its batches, each once (DSC-007); it then has no code of its own. */
    uniqueCodes: boolean().notNull().default(false),
    /** What shoppers and orders read beside the code; empty when the code says it all. */
    title: text().notNull(),
    kind: text({ enum: DISCOUNT_KINDS }).notNull(),
    /** Of a percentage, or of the units got: 1,000 is 10%. */
    percentageBps: integer(),
    /** Of a fixed amount: minor units of the store's currency. */
    amount: bigint({ mode: 'number' }),
    /** What it reduces; what counts as bought, for "buy X, get Y" (DSC-004). */
    appliesTo: text({ enum: DISCOUNT_SCOPES }).notNull(),
    buyQuantity: integer(),
    getQuantity: integer(),
    /** What the units got are among. */
    getAppliesTo: text({ enum: DISCOUNT_SCOPES }),
    maxUsesPerOrder: integer(),
    /** Automatic discounts are tried from the lowest number on. */
    priority: integer().notNull().default(0),
    /** The classes it lets apply beside it; two discounts combine when each allows the other. */
    combinesWith: text({ enum: DISCOUNT_CLASSES }).array().notNull().default([]),
    eligibility: text({ enum: DISCOUNT_ELIGIBILITIES }).notNull().default('everyone'),
    minSubtotalAmount: bigint({ mode: 'number' }),
    minQuantity: integer(),
    /** How often it may be used in all; null without a limit. */
    usageLimit: integer(),
    usageLimitPerCustomer: integer(),
    /** How many redemptions it has. */
    usedCount: integer().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    /** The first moment it no longer applies; null without an end. */
    endsAt: timestamp({ withTimezone: true }),
    status: text({ enum: DISCOUNT_STATUSES }).notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('discounts_store_id_code_key').on(table.storeId, table.code),
    index('discounts_store_id_created_at_id_idx').on(table.storeId, table.createdAt, table.id),
    check(
      'discounts_kind_check',
      sql`kind IN ('percentage', 'fixed_amount', 'free_shipping', 'buy_x_get_y')`,
    ),
    check(
      'discounts_value_check',
      sql`CASE kind
          WHEN 'percentage' THEN percentage_bps IS NOT NULL AND percentage_bps BETWEEN 1 AND 10000 AND amount IS NULL
          WHEN 'buy_x_get_y' THEN percentage_bps IS NOT NULL AND percentage_bps BETWEEN 1 AND 10000 AND amount IS NULL
          WHEN 'fixed_amount' THEN amount IS NOT NULL AND amount > 0 AND percentage_bps IS NULL
          ELSE percentage_bps IS NULL AND amount IS NULL AND applies_to = 'order' END`,
    ),
    check(
      'discounts_buy_x_get_y_check',
      sql`CASE kind
          WHEN 'buy_x_get_y' THEN buy_quantity IS NOT NULL AND get_quantity IS NOT NULL AND get_applies_to IS NOT NULL
            AND buy_quantity > 0 AND get_quantity > 0 AND (max_uses_per_order IS NULL OR max_uses_per_order > 0)
          ELSE num_nonnulls(buy_quantity, get_quantity, get_applies_to, max_uses_per_order) = 0 END`,
    ),
    check(
      'discounts_get_applies_to_check',
      sql`get_applies_to IN ('order', 'products', 'collections')`,
    ),
    check('discounts_automatic_title_check', sql`code IS NOT NULL OR title <> ''`),
    check('discounts_unique_codes_check', sql`NOT unique_codes OR code IS NULL`),
    check('discounts_priority_check', sql`priority BETWEEN 0 AND 1000`),
    check(
      'discounts_combines_with_check',
      sql`combines_with <@ ARRAY['product', 'order', 'shipping']`,
    ),
    check('discounts_eligibility_check', sql`eligibility IN ('everyone', 'segments', 'customers')`),
    check('discounts_applies_to_check', sql`applies_to IN ('order', 'products', 'collections')`),
    check('discounts_status_check', sql`status IN ('active', 'disabled')`),
    check('discounts_minimums_check', sql`min_subtotal_amount > 0 AND min_quantity > 0`),
    check('discounts_limits_check', sql`usage_limit > 0 AND usage_limit_per_customer > 0`),
    check('discounts_used_count_check', sql`used_count >= 0`),
    check('discounts_dates_check', sql`ends_at > starts_at`),
    check('discounts_version_check', sql`version >= 1`),
  ],
);

export const discountTargets = tenantTable(
  'discount_targets',
  {
    discountId: uuid().notNull(),
    targetType: text({ enum: DISCOUNT_TARGET_TYPES }).notNull(),
    targetId: uuid().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'discount_targets_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    unique('discount_targets_store_id_discount_id_target_id_key').on(
      table.storeId,
      table.discountId,
      table.targetId,
    ),
    check('discount_targets_target_type_check', sql`target_type IN ('product', 'collection')`),
  ],
);

/** What the units got are among, for "buy X, get Y"; `discount_targets` says what is bought. */
export const discountGetTargets = tenantTable(
  'discount_get_targets',
  {
    discountId: uuid().notNull(),
    targetType: text({ enum: DISCOUNT_TARGET_TYPES }).notNull(),
    targetId: uuid().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'discount_get_targets_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    unique('discount_get_targets_store_id_discount_id_target_id_key').on(
      table.storeId,
      table.discountId,
      table.targetId,
    ),
    check('discount_get_targets_target_type_check', sql`target_type IN ('product', 'collection')`),
  ],
);

/** The segments a discount is for. A segment that a discount names cannot be deleted. */
export const discountSegments = tenantTable(
  'discount_segments',
  { discountId: uuid().notNull(), segmentId: uuid().notNull() },
  (table) => [
    foreignKey({
      name: 'discount_segments_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'discount_segments_segment_fk',
      columns: [table.storeId, table.segmentId],
      foreignColumns: [customerSegments.storeId, customerSegments.id],
    }),
    unique('discount_segments_store_id_discount_id_segment_id_key').on(
      table.storeId,
      table.discountId,
      table.segmentId,
    ),
    index('discount_segments_store_id_segment_id_idx').on(table.storeId, table.segmentId),
  ],
);

/** The customers a discount is for. */
export const discountCustomers = tenantTable(
  'discount_customers',
  { discountId: uuid().notNull(), customerId: uuid().notNull() },
  (table) => [
    foreignKey({
      name: 'discount_customers_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'discount_customers_customer_fk',
      columns: [table.storeId, table.customerId],
      foreignColumns: [customers.storeId, customers.id],
    }).onDelete('cascade'),
    unique('discount_customers_store_id_discount_id_customer_id_key').on(
      table.storeId,
      table.discountId,
      table.customerId,
    ),
    index('discount_customers_store_id_customer_id_idx').on(table.storeId, table.customerId),
  ],
);

export const discountCodeBatches = tenantTable(
  'discount_code_batches',
  {
    discountId: uuid().notNull(),
    prefix: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'discount_code_batches_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    index('discount_code_batches_store_id_discount_id_idx').on(table.storeId, table.discountId),
  ],
);

/** A code that gives its discount once (DSC-007); used when a redemption names it. */
export const discountCodes = tenantTable(
  'discount_codes',
  {
    batchId: uuid().notNull(),
    discountId: uuid().notNull(),
    code: citext().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'discount_codes_batch_fk',
      columns: [table.storeId, table.batchId],
      foreignColumns: [discountCodeBatches.storeId, discountCodeBatches.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'discount_codes_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }).onDelete('cascade'),
    unique('discount_codes_store_id_code_key').on(table.storeId, table.code),
    index('discount_codes_store_id_batch_id_idx').on(table.storeId, table.batchId),
    index('discount_codes_store_id_discount_id_idx').on(table.storeId, table.discountId),
  ],
);

/** One use of a discount by one cart, and by its order once placed. */
export const discountRedemptions = tenantTable(
  'discount_redemptions',
  {
    discountId: uuid().notNull(),
    /** The unique code that gave it. */
    codeId: uuid(),
    /** The cart that uses it. Without a foreign key: the redemption outlives an old cart. */
    cartId: uuid().notNull(),
    /** The order the cart became; null while it is being paid for. */
    orderId: uuid(),
    customerId: uuid(),
    email: citext(),
    /** What it took off, in minor units of the store's currency. */
    amount: bigint({ mode: 'number' }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    // Restricts: a discount that was used is kept, for reports and for its limits.
    foreignKey({
      name: 'discount_redemptions_discount_fk',
      columns: [table.storeId, table.discountId],
      foreignColumns: [discounts.storeId, discounts.id],
    }),
    foreignKey({
      name: 'discount_redemptions_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    // Restricts too: a code that was used is kept.
    foreignKey({
      name: 'discount_redemptions_code_fk',
      columns: [table.storeId, table.codeId],
      foreignColumns: [discountCodes.storeId, discountCodes.id],
    }),
    // A unique code gives its discount once.
    unique('discount_redemptions_store_id_code_id_key').on(table.storeId, table.codeId),
    // A cart uses a discount once, however often it is claimed.
    unique('discount_redemptions_store_id_discount_id_cart_id_key').on(
      table.storeId,
      table.discountId,
      table.cartId,
    ),
    index('discount_redemptions_store_id_order_id_idx').on(table.storeId, table.orderId),
    // What a cart holds, to release it.
    index('discount_redemptions_store_id_cart_id_idx').on(table.storeId, table.cartId),
    // How often one customer used one discount, by account and by email.
    index('discount_redemptions_store_id_discount_id_customer_id_idx').on(
      table.storeId,
      table.discountId,
      table.customerId,
    ),
    index('discount_redemptions_store_id_discount_id_email_idx').on(
      table.storeId,
      table.discountId,
      table.email,
    ),
    check('discount_redemptions_amount_check', sql`amount >= 0`),
  ],
);
