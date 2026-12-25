// What the inventory use cases need (engineering standards §4): the store's stock through a
// repository of the open unit of work, the catalog's variants, and the outbox.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { AdjustmentReason, InventoryPolicy, StockLevel } from '../domain/stock.ts';

export interface LocationRecord {
  readonly id: Uuid;
  readonly name: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly createdAt: Date;
}

export interface LevelRecord extends StockLevel {
  readonly id: Uuid;
  readonly variantId: Uuid;
  readonly locationId: Uuid;
  readonly updatedAt: Date;
}

type MovementKind = 'adjustment' | 'sale' | 'fulfillment' | 'cancel' | 'restock';

/**
 * Who changes stock: a merchant's user, a shopper or an app by identifier, or the system. The
 * ledger also accepts `staff`, for platform staff acting in a store (P7).
 */
export type InventoryActor =
  | { readonly type: 'user' | 'shopper' | 'app'; readonly id: Uuid }
  | { readonly type: 'system'; readonly id: null };

export interface MovementRecord {
  readonly id: Uuid;
  readonly variantId: Uuid;
  readonly locationId: Uuid;
  readonly kind: MovementKind;
  readonly onHandDelta: number;
  readonly committedDelta: number;
  readonly reason: AdjustmentReason | null;
  readonly referenceType: string | null;
  readonly referenceId: Uuid | null;
  readonly actor: InventoryActor;
  readonly createdAt: Date;
}

/** Stock held for a cart while it is being paid for. */
export interface ReservationRecord {
  readonly id: Uuid;
  readonly variantId: Uuid;
  readonly locationId: Uuid;
  readonly cartId: Uuid;
  readonly paymentSessionId: Uuid;
  readonly quantity: number;
  readonly status: 'active' | 'committed' | 'released' | 'expired';
  readonly expiresAt: Date;
}

/** A position in a list ordered by creation, newest or oldest first. */
export interface OrderCommitment {
  readonly variantId: Uuid;
  readonly locationId: Uuid;
  readonly quantity: number;
}

export interface CreatedPosition {
  readonly createdAt: Date;
  readonly id: Uuid;
}

/** The store's stock, in the open unit of work; built per use. */
export interface InventoryRepository {
  defaultLocation(): Promise<LocationRecord | null>;
  findLocation(id: Uuid): Promise<LocationRecord | null>;
  /** In creation order, after `after`. */
  listLocations(after: CreatedPosition | null, limit: number): Promise<readonly LocationRecord[]>;
  /** Creates the default location unless the store has one. */
  ensureDefaultLocation(
    location: { readonly id: Uuid; readonly name: string },
    now: Date,
  ): Promise<void>;
  /** Creates a level of zero for each variant without one at the location. */
  ensureLevels(locationId: Uuid, variantIds: readonly Uuid[], now: Date): Promise<void>;
  /**
   * The levels of `variantIds` at the location, each locked for this unit (`FOR UPDATE`, in
   * variant order, so concurrent changes of several variants cannot deadlock).
   */
  lockLevels(
    locationId: Uuid,
    variantIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, LevelRecord>>;
  setOnHand(levelId: Uuid, onHand: number, now: Date): Promise<void>;
  setHeld(
    levelId: Uuid,
    held: Pick<StockLevel, 'committed' | 'reserved'>,
    now: Date,
  ): Promise<void>;
  /** What the cart holds, locked when it is about to change. */
  activeReservations(
    cartId: Uuid,
    options: { readonly lock: boolean },
  ): Promise<readonly ReservationRecord[]>;
  insertReservation(reservation: ReservationRecord, now: Date): Promise<void>;
  settleReservations(
    ids: readonly Uuid[],
    status: ReservationRecord['status'],
    now: Date,
  ): Promise<void>;
  /** What each variant has available, summed over its locations; variants without levels absent. */
  availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>>;
  /** The variants the store was told of, in one digest or in any. */
  lowStockNotices(digestId: Uuid | null): Promise<readonly { readonly variantId: Uuid }[]>;
  noteLowStock(digestId: Uuid, variantIds: readonly Uuid[], now: Date): Promise<void>;
  forgetLowStock(variantIds: readonly Uuid[]): Promise<void>;
  recordMovement(movement: MovementRecord): Promise<void>;
  /** What the ledger still commits to the order: its sale, less what was fulfilled or cancelled. */
  committedTo(orderId: Uuid): Promise<readonly OrderCommitment[]>;
  /** In variant order, after the variant `after`; only `variantIds` when given. */
  listLevels(query: {
    readonly locationId: Uuid;
    readonly variantIds: readonly Uuid[] | null;
    readonly after: Uuid | null;
    readonly limit: number;
  }): Promise<readonly LevelRecord[]>;
  /** Newest first, before `after`; filters combine. */
  listMovements(query: {
    readonly locationId: Uuid | null;
    readonly variantIds: readonly Uuid[] | null;
    readonly after: CreatedPosition | null;
    readonly limit: number;
  }): Promise<readonly MovementRecord[]>;
}

/** A variant as inventory needs it; the catalog owns it (`CatalogVariants`). */
export interface VariantSettings {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly tracked: boolean;
  readonly policy: InventoryPolicy;
}

/** What people call a variant: its product's title, its own title and its SKU. */
export interface VariantLabel {
  readonly productId: Uuid;
  readonly productTitle: string;
  readonly title: string;
  readonly sku: string | null;
}

interface InventoryVariants {
  /** The live variants among `variantIds` with their names, missing ones left out. */
  labels(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, VariantLabel>>;
  settings(
    variantIds: readonly Uuid[],
    options: { readonly lock: boolean },
  ): Promise<ReadonlyMap<Uuid, VariantSettings>>;
  idsOfProduct(
    productId: Uuid,
    options: { readonly includeRemoved: boolean },
  ): Promise<readonly Uuid[]>;
  /** The live variants of live products with each SKU. */
  idsBySku(skus: readonly string[]): Promise<ReadonlyMap<string, readonly Uuid[]>>;
}

/** `inventory.level_changed`, written to the outbox in the change's transaction. */
export interface LevelEvents {
  record(level: LevelRecord, actor: InventoryActor, occurredAt: Date): Promise<void>;
}

export interface InventoryDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly inventory: () => InventoryRepository;
  readonly variants: InventoryVariants;
  readonly events: LevelEvents;
}
