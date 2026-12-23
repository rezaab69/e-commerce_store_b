// Tables of the discounts module (data model §7; commerce flows §9): a store's discount codes, the
// products or collections a targeted one applies to, and who has used one. A target names its
// product or collection without a foreign key: those belong to the catalog, and one that is gone
// matches nothing. A redemption is written when a payment is about to be made and deleted when
// that payment comes to nothing; `used_count` always equals the discount's redemptions, and is
// changed only together with them, under the discount's row lock.
import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { orders } from '../orders/index.ts';

/** `buy_x_get_y` joins with DSC-004 (P6). */
export const DISCOUNT_KINDS = ['percentage', 'fixed_amount', 'free_shipping'] as const;
export const DISCOUNT_SCOPES = ['order', 'products', 'collections'] as const;
export const DISCOUNT_STATUSES = ['active', 'disabled'] as const;
export const DISCOUNT_TARGET_TYPES = ['product', 'collection'] as const;

export const discounts = tenantTable(
  'discounts',
  {
    /** What the shopper enters, in any case; null on an automatic discount (DSC-003, P6). */
    code: citext(),
    /** What shoppers and orders read beside the code; empty when the code says it all. */
    title: text().notNull(),
    kind: text({ enum: DISCOUNT_KINDS }).notNull(),
    /** Of a percentage: 1,000 is 10%. */
    percentageBps: integer(),
    /** Of a fixed amount: minor units of the store's currency. */
    amount: bigint({ mode: 'number' }),
    appliesTo: text({ enum: DISCOUNT_SCOPES }).notNull(),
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
    check('discounts_kind_check', sql`kind IN ('percentage', 'fixed_amount', 'free_shipping')`),
    check(
      'discounts_value_check',
      sql`CASE kind
          WHEN 'percentage' THEN percentage_bps IS NOT NULL AND percentage_bps BETWEEN 1 AND 10000 AND amount IS NULL
          WHEN 'fixed_amount' THEN amount IS NOT NULL AND amount > 0 AND percentage_bps IS NULL
          ELSE percentage_bps IS NULL AND amount IS NULL AND applies_to = 'order' END`,
    ),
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

/** One use of a discount by one cart, and by its order once placed. */
export const discountRedemptions = tenantTable(
  'discount_redemptions',
  {
    discountId: uuid().notNull(),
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
