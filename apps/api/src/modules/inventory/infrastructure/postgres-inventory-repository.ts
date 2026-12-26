// The store's stock (`tenant.locations`, `inventory_levels`, `inventory_movements`; data model §4)
// through a tenant repository of the current unit of work, so the store filter and row-level
// security apply. A level is changed only while it is locked (`lockLevels`, `FOR UPDATE`), and its
// ledger row is written in the same transaction; the runtime role cannot change a ledger row.
import type { Uuid } from '@sb/core';
import {
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  locations,
  lowStockNotices,
} from '@sb/db';
import { and, eq, gt, inArray, type SQL, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CreatedPosition,
  InventoryActor,
  InventoryRepository,
  LevelRecord,
  LocationRecord,
  MovementRecord,
  OrderCommitment,
  ReservationRecord,
} from '../application/ports.ts';

type LocationRow = typeof locations.$inferSelect;
type LevelRow = typeof inventoryLevels.$inferSelect;
type ReservationRow = typeof inventoryReservations.$inferSelect;
type MovementRow = typeof inventoryMovements.$inferSelect;

function locationOf(row: LocationRow): LocationRecord {
  return {
    id: row.id as Uuid,
    name: row.name,
    isDefault: row.isDefault,
    isActive: row.isActive,
    createdAt: row.createdAt,
  };
}

function levelOf(row: LevelRow): LevelRecord {
  return {
    id: row.id as Uuid,
    variantId: row.variantId as Uuid,
    locationId: row.locationId as Uuid,
    onHand: row.onHand,
    committed: row.committed,
    reserved: row.reserved,
    updatedAt: row.updatedAt,
  };
}

function reservationOf(row: ReservationRow): ReservationRecord {
  // Verified boundary: `insertReservation` alone writes these rows, and always with both.
  return {
    id: row.id as Uuid,
    variantId: row.variantId as Uuid,
    locationId: row.locationId as Uuid,
    cartId: row.cartId as Uuid,
    paymentSessionId: row.paymentSessionId as Uuid,
    quantity: row.quantity,
    status: row.status,
    expiresAt: row.expiresAt,
  };
}

function actorOf(row: MovementRow): InventoryActor {
  if (row.actorType === 'system' || row.actorId === null) return { type: 'system', id: null };
  // Nothing writes `staff` before platform staff act in stores (P7).
  if (row.actorType === 'staff') throw new Error(`Movement ${row.id} has a staff actor`);
  return { type: row.actorType, id: row.actorId as Uuid };
}

function movementOf(row: MovementRow): MovementRecord {
  return {
    id: row.id as Uuid,
    variantId: row.variantId as Uuid,
    locationId: row.locationId as Uuid,
    kind: row.kind,
    onHandDelta: row.onHandDelta,
    committedDelta: row.committedDelta,
    reason: row.reason,
    referenceType: row.referenceType,
    referenceId: row.referenceId as Uuid | null,
    actor: actorOf(row),
    createdAt: row.createdAt,
  };
}

const LOCATION_ORDER = [locations.createdAt, locations.id];
const MOVEMENT_ORDER = [inventoryMovements.createdAt, inventoryMovements.id];

/** Rows per statement: PostgreSQL takes 65,535 parameters. */
const NOTICES_CHUNK = 5_000;

class PostgresInventoryRepository extends TenantRepository implements InventoryRepository {
  async defaultLocation(): Promise<LocationRecord | null> {
    const [row] = await this.tx
      .select()
      .from(locations)
      .where(and(this.ofStore(locations.storeId), eq(locations.isDefault, true)))
      .limit(1);
    return row === undefined ? null : locationOf(row);
  }

  async findLocation(id: Uuid): Promise<LocationRecord | null> {
    const [row] = await this.tx
      .select()
      .from(locations)
      .where(and(this.ofStore(locations.storeId), eq(locations.id, id)))
      .limit(1);
    return row === undefined ? null : locationOf(row);
  }

  async listLocations(
    after: CreatedPosition | null,
    limit: number,
  ): Promise<readonly LocationRecord[]> {
    const rows = await this.tx
      .select()
      .from(locations)
      .where(
        and(
          this.ofStore(locations.storeId),
          keysetAfter(LOCATION_ORDER, 'asc', after === null ? null : [after.createdAt, after.id]),
        ),
      )
      .orderBy(...keysetOrder(LOCATION_ORDER, 'asc'))
      .limit(limit);
    return rows.map(locationOf);
  }

  async ensureDefaultLocation(location: { id: Uuid; name: string }, now: Date): Promise<void> {
    // The partial unique index allows one default per store; a second attempt does nothing.
    await this.tx
      .insert(locations)
      .values({
        id: location.id,
        storeId: this.storeId,
        name: location.name,
        isDefault: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  async ensureLevels(locationId: Uuid, variantIds: readonly Uuid[], now: Date): Promise<void> {
    if (variantIds.length === 0) return;
    await this.tx
      .insert(inventoryLevels)
      .values(
        variantIds.map((variantId) => ({
          storeId: this.storeId,
          variantId,
          locationId,
          onHand: 0,
          committed: 0,
          reserved: 0,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing({
        target: [inventoryLevels.storeId, inventoryLevels.variantId, inventoryLevels.locationId],
      });
  }

  async lockLevels(
    locationId: Uuid,
    variantIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, LevelRecord>> {
    if (variantIds.length === 0) return new Map();
    const rows = await this.tx
      .select()
      .from(inventoryLevels)
      .where(
        and(
          this.ofStore(inventoryLevels.storeId),
          eq(inventoryLevels.locationId, locationId),
          inArray(inventoryLevels.variantId, [...variantIds]),
        ),
      )
      .orderBy(inventoryLevels.variantId)
      .for('update');
    return new Map(rows.map((row) => [row.variantId as Uuid, levelOf(row)]));
  }

  async setOnHand(levelId: Uuid, onHand: number, now: Date): Promise<void> {
    await this.tx
      .update(inventoryLevels)
      .set({ onHand, updatedAt: now })
      .where(and(this.ofStore(inventoryLevels.storeId), eq(inventoryLevels.id, levelId)));
  }

  async setHeld(
    levelId: Uuid,
    { committed, reserved }: { readonly committed: number; readonly reserved: number },
    now: Date,
  ): Promise<void> {
    await this.tx
      .update(inventoryLevels)
      .set({ committed, reserved, updatedAt: now })
      .where(and(this.ofStore(inventoryLevels.storeId), eq(inventoryLevels.id, levelId)));
  }

  async activeReservations(
    cartId: Uuid,
    { lock }: { readonly lock: boolean },
  ): Promise<readonly ReservationRecord[]> {
    const query = this.tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          this.ofStore(inventoryReservations.storeId),
          eq(inventoryReservations.cartId, cartId),
          eq(inventoryReservations.status, 'active'),
        ),
      )
      .orderBy(inventoryReservations.id);
    const rows = lock ? await query.for('update') : await query;
    return rows.map(reservationOf);
  }

  async insertReservation(reservation: ReservationRecord, now: Date): Promise<void> {
    await this.tx
      .insert(inventoryReservations)
      .values({ ...reservation, storeId: this.storeId, createdAt: now, updatedAt: now });
  }

  async settleReservations(
    ids: readonly Uuid[],
    status: ReservationRecord['status'],
    now: Date,
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.tx
      .update(inventoryReservations)
      .set({ status, updatedAt: now })
      .where(
        and(
          this.ofStore(inventoryReservations.storeId),
          inArray(inventoryReservations.id, [...ids]),
        ),
      );
  }

  async availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>> {
    if (variantIds.length === 0) return new Map();
    const rows = await this.tx
      .select({
        variantId: inventoryLevels.variantId,
        available: sql<number>`sum(${inventoryLevels.onHand} - ${inventoryLevels.committed} - ${inventoryLevels.reserved})::int`,
      })
      .from(inventoryLevels)
      .where(
        and(
          this.ofStore(inventoryLevels.storeId),
          inArray(inventoryLevels.variantId, [...variantIds]),
        ),
      )
      .groupBy(inventoryLevels.variantId);
    return new Map(rows.map(({ variantId, available }) => [variantId as Uuid, available]));
  }

  async lowStockNotices(digestId: Uuid | null): Promise<readonly { readonly variantId: Uuid }[]> {
    const rows = await this.tx
      .select({ variantId: lowStockNotices.variantId })
      .from(lowStockNotices)
      .where(
        and(
          this.ofStore(lowStockNotices.storeId),
          digestId === null ? undefined : eq(lowStockNotices.digestId, digestId),
        ),
      );
    return rows.map(({ variantId }) => ({ variantId: variantId as Uuid }));
  }

  async noteLowStock(digestId: Uuid, variantIds: readonly Uuid[], now: Date): Promise<void> {
    for (let start = 0; start < variantIds.length; start += NOTICES_CHUNK) {
      await this.tx
        .insert(lowStockNotices)
        .values(
          variantIds
            .slice(start, start + NOTICES_CHUNK)
            .map((variantId) => ({ storeId: this.storeId, variantId, digestId, noticedAt: now })),
        )
        .onConflictDoNothing({ target: [lowStockNotices.storeId, lowStockNotices.variantId] });
    }
  }

  async forgetLowStock(variantIds: readonly Uuid[]): Promise<void> {
    for (let start = 0; start < variantIds.length; start += NOTICES_CHUNK) {
      await this.tx
        .delete(lowStockNotices)
        .where(
          and(
            this.ofStore(lowStockNotices.storeId),
            inArray(lowStockNotices.variantId, variantIds.slice(start, start + NOTICES_CHUNK)),
          ),
        );
    }
  }

  async recordMovement(movement: MovementRecord): Promise<void> {
    await this.tx.insert(inventoryMovements).values({
      id: movement.id,
      storeId: this.storeId,
      variantId: movement.variantId,
      locationId: movement.locationId,
      kind: movement.kind,
      onHandDelta: movement.onHandDelta,
      committedDelta: movement.committedDelta,
      reason: movement.reason,
      referenceType: movement.referenceType,
      referenceId: movement.referenceId,
      actorType: movement.actor.type,
      actorId: movement.actor.id,
      createdAt: movement.createdAt,
    });
  }

  async committedTo(orderId: Uuid): Promise<readonly OrderCommitment[]> {
    const { variantId, locationId, committedDelta } = inventoryMovements;
    const total = sql<number>`sum(${committedDelta})::int`;
    const rows = await this.tx
      .select({ variantId, locationId, quantity: total })
      .from(inventoryMovements)
      .where(
        and(
          this.ofStore(inventoryMovements.storeId),
          eq(inventoryMovements.referenceType, 'order'),
          eq(inventoryMovements.referenceId, orderId),
        ),
      )
      .groupBy(variantId, locationId)
      .having(sql`sum(${committedDelta}) > 0`)
      .orderBy(locationId, variantId);
    return rows.map((row) => ({
      variantId: row.variantId as Uuid,
      locationId: row.locationId as Uuid,
      quantity: row.quantity,
    }));
  }

  async listLevels(query: {
    locationId: Uuid;
    variantIds: readonly Uuid[] | null;
    after: Uuid | null;
    limit: number;
  }): Promise<readonly LevelRecord[]> {
    const rows = await this.tx
      .select()
      .from(inventoryLevels)
      .where(
        and(
          this.ofStore(inventoryLevels.storeId),
          eq(inventoryLevels.locationId, query.locationId),
          query.variantIds === null
            ? undefined
            : inArray(inventoryLevels.variantId, [...query.variantIds]),
          query.after === null ? undefined : gt(inventoryLevels.variantId, query.after),
        ),
      )
      .orderBy(inventoryLevels.variantId)
      .limit(query.limit);
    return rows.map(levelOf);
  }

  async listMovements(query: {
    locationId: Uuid | null;
    variantIds: readonly Uuid[] | null;
    after: CreatedPosition | null;
    limit: number;
  }): Promise<readonly MovementRecord[]> {
    const conditions: (SQL | undefined)[] = [
      this.ofStore(inventoryMovements.storeId),
      query.locationId === null ? undefined : eq(inventoryMovements.locationId, query.locationId),
      query.variantIds === null
        ? undefined
        : inArray(inventoryMovements.variantId, [...query.variantIds]),
      keysetAfter(
        MOVEMENT_ORDER,
        'desc',
        query.after === null ? null : [query.after.createdAt, query.after.id],
      ),
    ];
    const rows = await this.tx
      .select()
      .from(inventoryMovements)
      .where(and(...conditions))
      .orderBy(...keysetOrder(MOVEMENT_ORDER, 'desc'))
      .limit(query.limit);
    return rows.map(movementOf);
  }
}

/** A repository of the open unit's store, per use; outside a unit of work it throws. */
export function inventoryRepositoryOf(units: UnitOfWork): () => InventoryRepository {
  return () => new PostgresInventoryRepository(units.scope);
}

/**
 * The store's variants with stock available, summed over its locations: the subquery of the
 * catalog's stock filter (CAT-006), provided through `StockedVariantsRegistry`.
 */
export function stockedVariants(storeId: Uuid): SQL {
  return sql`select ${inventoryLevels.variantId} from ${inventoryLevels}
    where ${inventoryLevels.storeId} = ${storeId}
    group by ${inventoryLevels.variantId}
    having sum(${inventoryLevels.onHand} - ${inventoryLevels.committed} - ${inventoryLevels.reserved}) > 0`;
}
