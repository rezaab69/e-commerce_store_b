// Tables of the checkout module (P6-WP7; commerce flows §4.3): the orders staff prepare for a
// customer. A draft is a cart that staff fill, with their own prices and items, so that it is priced,
// taxed, paid and turned into an order as every other; this is what a cart does not know of it.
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

import { tenantTable } from '../../tenant-table.ts';
import { carts } from '../cart/index.ts';

export const draftOrders = tenantTable(
  'draft_orders',
  {
    /** From `store_counters` (`draft_number`). */
    number: bigint({ mode: 'number' }).notNull(),
    cartId: uuid().notNull(),
    /** What it came to and how many units it had when it was last saved, for the list. */
    totalAmount: bigint({ mode: 'number' }).notNull(),
    itemCount: integer().notNull(),
    /** Whom it is for, as the list shows and finds it. */
    email: text().notNull(),
    customerName: text().notNull(),
    /** To the customer, in the email with the link. */
    message: text().notNull(),
    sentAt: timestamp({ withTimezone: true }),
    /** For reference, without a foreign key: the order it became. */
    orderId: uuid(),
    createdBy: uuid(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'draft_orders_cart_fk',
      columns: [table.storeId, table.cartId],
      foreignColumns: [carts.storeId, carts.id],
    }).onDelete('cascade'),
    unique('draft_orders_store_id_number_key').on(table.storeId, table.number),
    unique('draft_orders_store_id_cart_id_key').on(table.storeId, table.cartId),
    index('draft_orders_store_id_created_at_idx').on(table.storeId, table.createdAt, table.id),
    check('draft_orders_amounts_check', sql`total_amount >= 0 and item_count >= 0`),
    check('draft_orders_version_check', sql`version >= 1`),
  ],
);
