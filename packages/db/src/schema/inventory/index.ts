// Tables of the inventory module (data model §4; commerce flows §6; INV-001 to INV-003): the
// store's locations, the stock of each variant at each location, the ledger of every change to it,
// and the reservations of payment sessions (used from P4). Every reference carries the store
// (composite foreign keys, data model §1.3). Timestamps have no database default: the writer sets
// them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import {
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
import { productVariants } from '../catalog/index.ts';

/** What moved stock (commerce flows §6.2); `adjustment` is the staff's, the rest arrive in P4. */
export const INVENTORY_MOVEMENT_KINDS = [
  'adjustment',
  'sale',
  'fulfillment',
  'cancel',
  'restock',
] as const;

/** Why staff adjusted stock (INV-003). */
export const INVENTORY_ADJUSTMENT_REASONS = [
  'correction',
  'received',
  'returned',
  'damaged',
  'theft_or_loss',
  'promotion',
  'other',
] as const;

/** Who moved stock: the actor types of the event envelope (API design §11.1). */
export const INVENTORY_ACTOR_TYPES = ['user', 'staff', 'app', 'system', 'shopper'] as const;

export const INVENTORY_RESERVATION_STATUSES = [
  'active',
  'committed',
  'released',
  'expired',
] as const;

/** Where stock is kept. Every store has one default location from provisioning on. */
export const locations = tenantTable(
  'locations',
  {
    name: text().notNull(),
    address: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    isDefault: boolean().notNull(),
    isActive: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('locations_one_default_per_store_idx')
      .on(table.storeId)
      .where(sql`is_default`),
    check('locations_default_active_check', sql`not is_default or is_active`),
  ],
);

/**
 * The stock of a tracked variant at a location (commerce flows §6.1). `available` is
 * `on_hand − committed − reserved`, computed and never stored. `on_hand` is negative only for a
 * variant that keeps selling when out of stock (`continue`).
 */
export const inventoryLevels = tenantTable(
  'inventory_levels',
  {
    variantId: uuid().notNull(),
    locationId: uuid().notNull(),
    onHand: integer().notNull(),
    committed: integer().notNull(),
    reserved: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'inventory_levels_variant_fk',
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariants.storeId, productVariants.id],
    }),
    foreignKey({
      name: 'inventory_levels_location_fk',
      columns: [table.storeId, table.locationId],
      foreignColumns: [locations.storeId, locations.id],
    }),
    unique('inventory_levels_store_id_variant_id_location_id_key').on(
      table.storeId,
      table.variantId,
      table.locationId,
    ),
    // The list of a location's levels, in variant order (API design §6.1).
    index('inventory_levels_store_id_location_id_variant_id_idx').on(
      table.storeId,
      table.locationId,
      table.variantId,
    ),
    check('inventory_levels_quantities_check', sql`committed >= 0 and reserved >= 0`),
  ],
);

/**
 * The append-only ledger of stock (NFR-DATA-03): every change to `on_hand` or `committed` writes
 * one row in the transaction of the change, so the deltas of a level always sum to it. The runtime
 * role may insert and read, never update or delete (the migration revokes it).
 */
export const inventoryMovements = tenantTable(
  'inventory_movements',
  {
    variantId: uuid().notNull(),
    locationId: uuid().notNull(),
    kind: text({ enum: INVENTORY_MOVEMENT_KINDS }).notNull(),
    onHandDelta: integer().notNull(),
    committedDelta: integer().notNull(),
    /** Required for an adjustment, absent otherwise. */
    reason: text({ enum: INVENTORY_ADJUSTMENT_REASONS }),
    /** What caused it, such as `order` and its id (from P4); absent for an adjustment. */
    referenceType: text(),
    referenceId: uuid(),
    actorType: text({ enum: INVENTORY_ACTOR_TYPES }).notNull(),
    /** The user, staff member, app or shopper; null for the system. */
    actorId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'inventory_movements_variant_fk',
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariants.storeId, productVariants.id],
    }),
    foreignKey({
      name: 'inventory_movements_location_fk',
      columns: [table.storeId, table.locationId],
      foreignColumns: [locations.storeId, locations.id],
    }),
    // The history, newest first: the store's, and one variant's (INV-003).
    index('inventory_movements_store_id_created_at_id_idx').on(
      table.storeId,
      table.createdAt,
      table.id,
    ),
    index('inventory_movements_store_id_variant_id_created_at_id_idx').on(
      table.storeId,
      table.variantId,
      table.createdAt,
      table.id,
    ),
    // What an order took, when it is cancelled (P4-WP8).
    index('inventory_movements_store_id_reference_id_idx')
      .on(table.storeId, table.referenceId)
      .where(sql`reference_id is not null`),
    check(
      'inventory_movements_kind_check',
      sql`kind in ('adjustment', 'sale', 'fulfillment', 'cancel', 'restock')`,
    ),
    check(
      'inventory_movements_reason_check',
      sql`(kind = 'adjustment') = (reason is not null) and (reason is null or reason in ('correction', 'received', 'returned', 'damaged', 'theft_or_loss', 'promotion', 'other'))`,
    ),
    check(
      'inventory_movements_actor_check',
      sql`actor_type in ('user', 'staff', 'app', 'system', 'shopper') and (actor_type = 'system') = (actor_id is null)`,
    ),
    check('inventory_movements_delta_check', sql`on_hand_delta <> 0 or committed_delta <> 0`),
  ],
);

/**
 * Stock held by an open payment session, until it is committed by an order, released or expired
 * (commerce flows §6.2–6.3). The cart and the payment session are named without foreign keys: a
 * reservation is written before its payment session, and may outlive the cart.
 */
export const inventoryReservations = tenantTable(
  'inventory_reservations',
  {
    variantId: uuid().notNull(),
    locationId: uuid().notNull(),
    cartId: uuid(),
    paymentSessionId: uuid(),
    quantity: integer().notNull(),
    status: text({ enum: INVENTORY_RESERVATION_STATUSES }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'inventory_reservations_variant_fk',
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariants.storeId, productVariants.id],
    }),
    foreignKey({
      name: 'inventory_reservations_location_fk',
      columns: [table.storeId, table.locationId],
      foreignColumns: [locations.storeId, locations.id],
    }),
    // The reaper's: a store's active reservations by expiry (store_id first, data model §1.5).
    index('inventory_reservations_store_id_expires_at_idx')
      .on(table.storeId, table.expiresAt)
      .where(sql`status = 'active'`),
    // What a cart holds, to release or commit it (P4-WP7).
    index('inventory_reservations_store_id_cart_id_idx')
      .on(table.storeId, table.cartId)
      .where(sql`status = 'active'`),
    check('inventory_reservations_quantity_check', sql`quantity > 0`),
    check(
      'inventory_reservations_status_check',
      sql`status in ('active', 'committed', 'released', 'expired')`,
    ),
  ],
);

/**
 * The variants a store was told are running out (INV-005), so that a digest names each once until
 * it is above its threshold again.
 */
export const lowStockNotices = tenantTable(
  'low_stock_notices',
  {
    variantId: uuid().notNull(),
    /** The telling it was named in. */
    digestId: uuid().notNull(),
    noticedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'low_stock_notices_variant_fk',
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariants.storeId, productVariants.id],
    }),
    unique('low_stock_notices_store_id_variant_id_key').on(table.storeId, table.variantId),
  ],
);
