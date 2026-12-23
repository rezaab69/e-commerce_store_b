// Tables of the cart module (data model §6; commerce flows §3; ADR-014): the cart, which carries a
// purchase up to its order, and its lines. A guest cart is found by its identifier and proved by a
// token, of which only the SHA-256 hash is kept. A line names its variant without a foreign key:
// the variant belongs to the catalog, and a line whose variant is gone is shown unavailable. What
// the shopper last saw of a line (its price and whether it could be bought) is kept with it, so
// the next read can say what changed (CRT-003). Timestamps have no database default: the writer
// sets them from its injected clock.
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
import { customers } from '../customers/index.ts';

export const CART_STATUSES = ['active', 'locked', 'completed', 'expired'] as const;

/** A name and a value, as line properties and cart attributes are kept. */
export interface CartPropertyRow {
  readonly name: string;
  readonly value: string;
}

/** A cart: its lines, and the checkout's contact, addresses and choices. */
export const carts = tenantTable(
  'carts',
  {
    /** SHA-256 of the cart's token, in hexadecimal. */
    tokenHash: text().notNull(),
    /** The account the cart is saved in (CRT-004). */
    customerId: uuid(),
    status: text({ enum: CART_STATUSES }).notNull(),
    currencyCode: text().notNull(),
    email: text(),
    phone: text(),
    shippingAddress: jsonb(),
    billingAddress: jsonb(),
    shippingRate: jsonb(),
    discountCodes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text(),
    attributes: jsonb().$type<readonly CartPropertyRow[]>().notNull(),
    marketingOptIn: boolean().notNull().default(false),
    attribution: jsonb(),
    /**
     * While it is being paid for: the order it becomes, with the amounts the shopper agreed to
     * (commerce flows §3). Written with the lock and removed with it.
     */
    checkoutSnapshot: jsonb(),
    /** When the payment it is locked for ends; whatever still holds it later is released. */
    lockedUntil: timestamp({ withTimezone: true }),
    checkoutStartedAt: timestamp({ withTimezone: true }),
    completedAt: timestamp({ withTimezone: true }),
    abandonedNotifiedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    check('carts_status_check', sql`status in ('active', 'locked', 'completed', 'expired')`),
    check('carts_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
    check('carts_version_check', sql`version >= 1`),
    check(
      'carts_locked_check',
      sql`(status = 'locked') = (locked_until is not null) and (locked_until is null) = (checkout_snapshot is null)`,
    ),
    foreignKey({
      name: 'carts_customer_fk',
      columns: [table.storeId, table.customerId],
      foreignColumns: [customers.storeId, customers.id],
    }),
    // A customer's saved carts, for the merge on sign-in.
    index('carts_store_id_customer_id_idx').on(table.storeId, table.customerId),
    // The reaper: carts whose payment is over (P4-WP7).
    index('carts_store_id_locked_until_idx')
      .on(table.storeId, table.lockedUntil)
      .where(sql`status = 'locked'`),
    // The nightly cleanup: carts past their time, by store.
    index('carts_store_id_expires_at_idx').on(table.storeId, table.expiresAt),
  ],
);

/** A line of a cart: a variant, how many, and the shopper's properties (CRT-005). */
export const cartLines = tenantTable(
  'cart_lines',
  {
    cartId: uuid().notNull(),
    variantId: uuid().notNull(),
    quantity: integer().notNull(),
    properties: jsonb().$type<readonly CartPropertyRow[]>().notNull(),
    /** The place among the cart's lines, in the order they were added. */
    position: integer().notNull(),
    /** The unit price the shopper last saw, in minor units. */
    seenPriceAmount: bigint({ mode: 'number' }).notNull(),
    /** Whether the shopper last saw the line as one that could be bought. */
    seenAvailable: boolean().notNull(),
    /** Its titles when last seen, shown once the variant is gone. */
    productTitle: text().notNull(),
    variantTitle: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'cart_lines_cart_fk',
      columns: [table.storeId, table.cartId],
      foreignColumns: [carts.storeId, carts.id],
    }).onDelete('cascade'),
    index('cart_lines_store_id_cart_id_position_idx').on(
      table.storeId,
      table.cartId,
      table.position,
    ),
    check('cart_lines_quantity_check', sql`quantity > 0`),
    check('cart_lines_position_check', sql`position >= 0`),
    check('cart_lines_seen_price_amount_check', sql`seen_price_amount >= 0`),
  ],
);
