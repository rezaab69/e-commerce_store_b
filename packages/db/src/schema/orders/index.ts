// Tables of the orders module (data model §6; commerce flows §4, §7): what was bought, by whom, for
// how much, as it was when the order was placed. Everything about the goods and the amounts is a
// copy: nothing a merchant changes later in the catalog, the discounts or the shipping rates
// reaches an order. An order is never deleted, and its timeline is append-only. Timestamps have no
// database default: the writer sets them from its clock.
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
  uuid,
} from 'drizzle-orm/pg-core';

import { citext } from '../columns.ts';
import { tenantTable } from '../../tenant-table.ts';
import { customers } from '../customers/index.ts';

export const ORDER_FINANCIAL_STATUSES = [
  'pending',
  'authorized',
  'paid',
  'partially_refunded',
  'refunded',
  'voided',
] as const;
export const ORDER_FULFILLMENT_STATUSES = [
  'unfulfilled',
  'partially_fulfilled',
  'fulfilled',
  'not_required',
] as const;
export const ORDER_STATUSES = ['open', 'archived', 'cancelled'] as const;
export const ORDER_DISCOUNT_TARGETS = ['line', 'order', 'shipping'] as const;
export const ORDER_ACTOR_TYPES = ['user', 'staff', 'app', 'shopper', 'system'] as const;

/** Money in minor units of the order's currency. */
const amount = () => bigint({ mode: 'number' }).notNull();

/** A placed order: the totals the shopper agreed to, and its three statuses. */
export const orders = tenantTable(
  'orders',
  {
    /** Counts up in each store (`store_counters`). */
    number: bigint({ mode: 'number' }).notNull(),
    /** The number as people read it, with the store's prefix and suffix of the day. */
    name: text().notNull(),
    /** The cart it was. Without a foreign key: the order outlives the cart. */
    cartId: uuid().notNull(),
    customerId: uuid(),
    email: citext().notNull(),
    phone: text().notNull(),
    currencyCode: text().notNull(),
    subtotalAmount: amount(),
    discountTotalAmount: amount(),
    shippingTotalAmount: amount(),
    taxTotalAmount: amount(),
    totalAmount: amount(),
    refundedAmount: amount(),
    taxesIncluded: boolean().notNull(),
    financialStatus: text({ enum: ORDER_FINANCIAL_STATUSES }).notNull(),
    /** What staff asked of a payment that is held, until its provider has answered (PAY-009). */
    paymentAction: text({ enum: ['capture', 'void'] }),
    fulfillmentStatus: text({ enum: ORDER_FULFILLMENT_STATUSES }).notNull(),
    status: text({ enum: ORDER_STATUSES }).notNull(),
    cancelReason: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    /** Null when nothing ships. */
    shippingAddress: jsonb(),
    /** Null when it is the shipping address. */
    billingAddress: jsonb(),
    note: text().notNull(),
    /** What the storefront attached to the cart (CRT-005). */
    attributes: jsonb().notNull(),
    /** Where its shopper came from (MKT-001); null when nobody could tell. */
    attribution: jsonb(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    channel: text().notNull(),
    /** Paid with a provider's sandbox: no money moved. */
    isTest: boolean().notNull(),
    locale: text().notNull(),
    calculationVersion: integer().notNull(),
    /** How it is paid, as the shopper saw it; null when there was nothing to pay. */
    paymentProvider: text(),
    paymentMethodName: text(),
    /** What the shopper has to do to pay a manual method, as it was at the time. */
    paymentInstructions: text().notNull(),
    /** SHA-256 of the token of its status page, in hexadecimal. */
    statusTokenHash: text().notNull(),
    placedAt: timestamp({ withTimezone: true }).notNull(),
    version: integer().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'orders_customer_fk',
      columns: [table.storeId, table.customerId],
      foreignColumns: [customers.storeId, customers.id],
    }),
    unique('orders_store_id_number_key').on(table.storeId, table.number),
    // One order per cart, whoever completes it and however often (commerce flows §4.1).
    unique('orders_store_id_cart_id_key').on(table.storeId, table.cartId),
    unique('orders_store_id_status_token_hash_key').on(table.storeId, table.statusTokenHash),
    index('orders_store_id_customer_id_idx').on(table.storeId, table.customerId),
    index('orders_store_id_placed_at_idx').on(table.storeId, table.placedAt),
    // Payments that are held and not taken yet (PAY-009).
    index('orders_store_id_authorized_idx')
      .on(table.storeId, table.placedAt)
      .where(sql`financial_status = 'authorized'`),
    check(
      'orders_financial_status_check',
      sql`financial_status in ('pending', 'authorized', 'paid', 'partially_refunded', 'refunded', 'voided')`,
    ),
    check(
      'orders_fulfillment_status_check',
      sql`fulfillment_status in ('unfulfilled', 'partially_fulfilled', 'fulfilled', 'not_required')`,
    ),
    check(
      'orders_payment_action_check',
      sql`payment_action is null or (payment_action in ('capture', 'void') and financial_status = 'authorized')`,
    ),
    check('orders_status_check', sql`status in ('open', 'archived', 'cancelled')`),
    check('orders_status_token_hash_check', sql`status_token_hash ~ '^[0-9a-f]{64}$'`),
    check(
      'orders_amounts_check',
      sql`subtotal_amount >= 0 and discount_total_amount >= 0 and shipping_total_amount >= 0 and tax_total_amount >= 0 and total_amount >= 0`,
    ),
    // PAY-010: never more given back than was paid.
    check('orders_refunded_amount_check', sql`refunded_amount between 0 and total_amount`),
    check('orders_version_check', sql`version >= 1`),
  ],
);

/** A line as it was sold. */
export const orderLines = tenantTable(
  'order_lines',
  {
    orderId: uuid().notNull(),
    /** For reference, without foreign keys: the line does not depend on the live product. */
    variantId: uuid().notNull(),
    productId: uuid().notNull(),
    position: integer().notNull(),
    title: text().notNull(),
    variantTitle: text().notNull(),
    sku: text(),
    /** The library image it was shown with. */
    imageId: uuid(),
    quantity: integer().notNull(),
    unitPriceAmount: amount(),
    subtotalAmount: amount(),
    discountAmount: amount(),
    taxAmount: amount(),
    totalAmount: amount(),
    /** Not of the catalog (ORD-008): its variant and product are the identifier of a cart's line. */
    isCustom: boolean().notNull().default(false),
    isTaxable: boolean().notNull(),
    requiresShipping: boolean().notNull(),
    weightGrams: integer(),
    properties: jsonb().notNull(),
    fulfilledQuantity: integer().notNull(),
    refundedQuantity: integer().notNull(),
    /** Those of the refunded that had not been sent, and never will be. */
    removedQuantity: integer().notNull().default(0),
  },
  (table) => [
    foreignKey({
      name: 'order_lines_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    index('order_lines_store_id_order_id_position_idx').on(
      table.storeId,
      table.orderId,
      table.position,
    ),
    index('order_lines_store_id_variant_id_idx').on(table.storeId, table.variantId),
    check('order_lines_quantity_check', sql`quantity > 0`),
    check(
      'order_lines_amounts_check',
      sql`unit_price_amount >= 0 and subtotal_amount >= 0 and discount_amount between 0 and subtotal_amount and tax_amount >= 0 and total_amount >= 0`,
    ),
    check('order_lines_fulfilled_quantity_check', sql`fulfilled_quantity between 0 and quantity`),
    check('order_lines_refunded_quantity_check', sql`refunded_quantity between 0 and quantity`),
    // What was sent and what never will be are different units.
    check(
      'order_lines_removed_quantity_check',
      sql`removed_quantity between 0 and refunded_quantity and fulfilled_quantity + removed_quantity <= quantity`,
    ),
  ],
);

/** The invoice of an order (ORD-006): numbered in its store when it is first made, once. */
export const invoices = tenantTable(
  'invoices',
  {
    orderId: uuid().notNull(),
    /** From `store_counters`; null where invoices go by the number of their order. */
    number: bigint({ mode: 'number' }),
    /** As it is printed. */
    name: text().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'invoices_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    unique('invoices_store_id_order_id_key').on(table.storeId, table.orderId),
    unique('invoices_store_id_number_key').on(table.storeId, table.number),
  ],
);

/** How the goods reach the shopper (FUL-004). */
export const DELIVERY_METHODS = ['shipping', 'pickup', 'local_delivery'] as const;

/** The shipping the shopper chose. */
export const orderShippingLines = tenantTable(
  'order_shipping_lines',
  {
    orderId: uuid().notNull(),
    title: text().notNull(),
    code: text().notNull(),
    method: text({ enum: DELIVERY_METHODS }).notNull().default('shipping'),
    /** Where and when to collect it, or how it is brought, as the merchant wrote it (FUL-004). */
    instructions: text().notNull().default(''),
    amount: amount(),
    discountAmount: amount(),
    taxAmount: amount(),
  },
  (table) => [
    foreignKey({
      name: 'order_shipping_lines_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    index('order_shipping_lines_store_id_order_id_idx').on(table.storeId, table.orderId),
    check(
      'order_shipping_lines_method_check',
      sql`method in ('shipping', 'pickup', 'local_delivery')`,
    ),
    check(
      'order_shipping_lines_amounts_check',
      sql`amount >= 0 and discount_amount between 0 and amount and tax_amount >= 0`,
    ),
  ],
);

/** The tax of one rate on one line or on the shipping (TAX-003). */
export const orderTaxLines = tenantTable(
  'order_tax_lines',
  {
    orderId: uuid().notNull(),
    orderLineId: uuid(),
    orderShippingLineId: uuid(),
    title: text().notNull(),
    /** A fraction with six decimals: `0.190000` is 19%. */
    rate: text().notNull(),
    amount: amount(),
    countryCode: text(),
    regionCode: text(),
  },
  (table) => [
    foreignKey({
      name: 'order_tax_lines_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    foreignKey({
      name: 'order_tax_lines_order_line_fk',
      columns: [table.storeId, table.orderLineId],
      foreignColumns: [orderLines.storeId, orderLines.id],
    }),
    foreignKey({
      name: 'order_tax_lines_order_shipping_line_fk',
      columns: [table.storeId, table.orderShippingLineId],
      foreignColumns: [orderShippingLines.storeId, orderShippingLines.id],
    }),
    index('order_tax_lines_store_id_order_id_idx').on(table.storeId, table.orderId),
    index('order_tax_lines_store_id_order_line_id_idx').on(table.storeId, table.orderLineId),
    index('order_tax_lines_store_id_order_shipping_line_id_idx').on(
      table.storeId,
      table.orderShippingLineId,
    ),
    check('order_tax_lines_amount_check', sql`amount >= 0`),
    check(
      'order_tax_lines_target_check',
      sql`(order_line_id is null) <> (order_shipping_line_id is null)`,
    ),
  ],
);

/** A discount that applied; what it took off each line is in the line. */
export const orderDiscountLines = tenantTable(
  'order_discount_lines',
  {
    orderId: uuid().notNull(),
    /** For reference, without a foreign key. */
    discountId: uuid(),
    code: text(),
    title: text().notNull(),
    kind: text().notNull(),
    target: text({ enum: ORDER_DISCOUNT_TARGETS }).notNull(),
    amount: amount(),
  },
  (table) => [
    foreignKey({
      name: 'order_discount_lines_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    index('order_discount_lines_store_id_order_id_idx').on(table.storeId, table.orderId),
    check('order_discount_lines_target_check', sql`target in ('line', 'order', 'shipping')`),
    check('order_discount_lines_amount_check', sql`amount >= 0`),
  ],
);

/** The order's timeline. Append-only. */
export const orderEvents = tenantTable(
  'order_events',
  {
    orderId: uuid().notNull(),
    /** What happened, such as `placed` or `oversold`; the admin words it. */
    type: text().notNull(),
    /** A staff member's own words. */
    message: text(),
    data: jsonb().notNull(),
    actorType: text({ enum: ORDER_ACTOR_TYPES }).notNull(),
    actorId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'order_events_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    index('order_events_store_id_order_id_created_at_idx').on(
      table.storeId,
      table.orderId,
      table.createdAt,
    ),
    check(
      'order_events_actor_type_check',
      sql`actor_type in ('user', 'staff', 'app', 'shopper', 'system')`,
    ),
  ],
);
