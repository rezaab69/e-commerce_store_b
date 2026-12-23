// What happens to an order after the sale (data model §6; commerce flows §8; P4-WP9): what was sent
// and what was given back. Beside `index.ts` because a refund names its transaction, and the
// payments' tables name orders.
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { transactions } from '../payments/index.ts';
import { orderLines, orders } from './index.ts';

export const FULFILLMENT_STATUSES = ['pending', 'shipped', 'delivered', 'cancelled'] as const;
export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export const REFUND_METHODS = ['provider', 'manual'] as const;

/** A shipment of some or all of an order. */
export const fulfillments = tenantTable(
  'fulfillments',
  {
    orderId: uuid().notNull(),
    status: text({ enum: FULFILLMENT_STATUSES }).notNull(),
    /** Empty while nobody gave them. */
    trackingCompany: text().notNull(),
    trackingNumber: text().notNull(),
    trackingUrl: text().notNull(),
    shippedAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fulfillments_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    index('fulfillments_store_id_order_id_idx').on(table.storeId, table.orderId),
    check(
      'fulfillments_status_check',
      sql`status in ('pending', 'shipped', 'delivered', 'cancelled')`,
    ),
  ],
);

/** Append-only; `order_lines.fulfilled_quantity` is their sum. */
export const fulfillmentLines = tenantTable(
  'fulfillment_lines',
  {
    fulfillmentId: uuid().notNull(),
    orderLineId: uuid().notNull(),
    quantity: integer().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fulfillment_lines_fulfillment_fk',
      columns: [table.storeId, table.fulfillmentId],
      foreignColumns: [fulfillments.storeId, fulfillments.id],
    }),
    foreignKey({
      name: 'fulfillment_lines_order_line_fk',
      columns: [table.storeId, table.orderLineId],
      foreignColumns: [orderLines.storeId, orderLines.id],
    }),
    uniqueIndex('fulfillment_lines_store_id_fulfillment_id_order_line_id_key').on(
      table.storeId,
      table.fulfillmentId,
      table.orderLineId,
    ),
    index('fulfillment_lines_store_id_order_line_id_idx').on(table.storeId, table.orderLineId),
    check('fulfillment_lines_quantity_check', sql`quantity > 0`),
  ],
);

/** Money given back, or to be: `pending` until the provider has answered. */
export const refunds = tenantTable(
  'refunds',
  {
    orderId: uuid().notNull(),
    status: text({ enum: REFUND_STATUSES }).notNull(),
    /** `manual`: staff give the money back themselves. */
    method: text({ enum: REFUND_METHODS }).notNull(),
    /** In minor units of the order's currency; what of it is for the shipping. */
    amount: bigint({ mode: 'number' }).notNull(),
    shippingAmount: bigint({ mode: 'number' }).notNull(),
    reason: text().notNull(),
    note: text().notNull(),
    /** The provider's reason for refusing. */
    errorCode: text(),
    /** Its row in the ledger, once it has an outcome. */
    transactionId: uuid(),
    /** The member of staff who asked for it. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    settledAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'refunds_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    foreignKey({
      name: 'refunds_transaction_fk',
      columns: [table.storeId, table.transactionId],
      foreignColumns: [transactions.storeId, transactions.id],
    }),
    index('refunds_store_id_order_id_idx').on(table.storeId, table.orderId),
    index('refunds_store_id_transaction_id_idx').on(table.storeId, table.transactionId),
    // One at a time: the next is decided on what this one leaves.
    uniqueIndex('refunds_store_id_order_id_pending_key')
      .on(table.storeId, table.orderId)
      .where(sql`status = 'pending'`),
    check('refunds_status_check', sql`status in ('pending', 'succeeded', 'failed')`),
    check('refunds_method_check', sql`method in ('provider', 'manual')`),
    check('refunds_amount_check', sql`amount > 0 and shipping_amount between 0 and amount`),
    check(
      'refunds_settled_check',
      sql`(status = 'pending') = (settled_at is null) and (status = 'pending') = (transaction_id is null)`,
    ),
  ],
);

/** The units a refund is for. Append-only. */
export const refundLines = tenantTable(
  'refund_lines',
  {
    refundId: uuid().notNull(),
    orderLineId: uuid().notNull(),
    quantity: integer().notNull(),
    /** Their share of the line. The refund itself may be of another amount. */
    amount: bigint({ mode: 'number' }).notNull(),
    /** Whether the units can be sold again. */
    restock: boolean().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'refund_lines_refund_fk',
      columns: [table.storeId, table.refundId],
      foreignColumns: [refunds.storeId, refunds.id],
    }),
    foreignKey({
      name: 'refund_lines_order_line_fk',
      columns: [table.storeId, table.orderLineId],
      foreignColumns: [orderLines.storeId, orderLines.id],
    }),
    uniqueIndex('refund_lines_store_id_refund_id_order_line_id_key').on(
      table.storeId,
      table.refundId,
      table.orderLineId,
    ),
    index('refund_lines_store_id_order_line_id_idx').on(table.storeId, table.orderLineId),
    check('refund_lines_quantity_check', sql`quantity > 0`),
    check('refund_lines_amount_check', sql`amount >= 0`),
  ],
);
