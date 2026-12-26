// In-memory adapters of the inventory ports, for the use-case unit tests (testing strategy §7).
// Row locks, constraints, the outbox and row-level security are proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import type {
  CreatedPosition,
  InventoryActor,
  InventoryRepository,
  LevelRecord,
  LocationRecord,
  MovementRecord,
  OrderCommitment,
  ReservationRecord,
  VariantSettings,
  InventoryDependencies,
} from '../application/ports.ts';
import { createInventoryUseCases, type InventoryUseCases } from '../application/inventory.ts';
import { InventoryReservations } from '../application/reservations.ts';
import type { InventoryPolicy, StockLevel } from '../domain/stock.ts';

function newerFirst(a: CreatedPosition, b: CreatedPosition): number {
  return b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

class InMemoryInventory implements InventoryRepository {
  readonly locations = new Map<Uuid, LocationRecord>();
  readonly levels = new Map<string, LevelRecord>();
  readonly movements: MovementRecord[] = [];
  /** The digest each variant was named in. */
  readonly notices = new Map<Uuid, Uuid>();
  reservations: ReservationRecord[] = [];
  readonly #ids: () => Uuid;

  constructor(ids: () => Uuid) {
    this.#ids = ids;
  }

  level(variantId: Uuid, locationId: Uuid): LevelRecord | undefined {
    return this.levels.get(`${variantId}:${locationId}`);
  }

  defaultLocation(): Promise<LocationRecord | null> {
    return Promise.resolve([...this.locations.values()].find(({ isDefault }) => isDefault) ?? null);
  }

  findLocation(id: Uuid): Promise<LocationRecord | null> {
    return Promise.resolve(this.locations.get(id) ?? null);
  }

  listLocations(after: CreatedPosition | null, limit: number): Promise<readonly LocationRecord[]> {
    const sorted = [...this.locations.values()].sort((a, b) => -newerFirst(a, b));
    return Promise.resolve(
      sorted.filter((row) => after === null || -newerFirst(row, after) > 0).slice(0, limit),
    );
  }

  async ensureDefaultLocation(location: { id: Uuid; name: string }, now: Date): Promise<void> {
    if ((await this.defaultLocation()) !== null) return;
    this.locations.set(location.id, {
      id: location.id,
      name: location.name,
      isDefault: true,
      isActive: true,
      createdAt: now,
    });
  }

  ensureLevels(locationId: Uuid, variantIds: readonly Uuid[], now: Date): Promise<void> {
    for (const variantId of variantIds) {
      if (this.level(variantId, locationId) !== undefined) continue;
      this.levels.set(`${variantId}:${locationId}`, {
        id: this.#ids(),
        variantId,
        locationId,
        onHand: 0,
        committed: 0,
        reserved: 0,
        updatedAt: now,
      });
    }
    return Promise.resolve();
  }

  lockLevels(
    locationId: Uuid,
    variantIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, LevelRecord>> {
    return Promise.resolve(
      new Map(
        variantIds.flatMap((variantId) => {
          const level = this.level(variantId, locationId);
          return level === undefined ? [] : [[variantId, level] as const];
        }),
      ),
    );
  }

  availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>> {
    const available = new Map<Uuid, number>();
    for (const level of this.levels.values()) {
      if (!variantIds.includes(level.variantId)) continue;
      available.set(
        level.variantId,
        (available.get(level.variantId) ?? 0) + level.onHand - level.committed - level.reserved,
      );
    }
    return Promise.resolve(available);
  }

  setOnHand(levelId: Uuid, onHand: number, now: Date): Promise<void> {
    for (const [key, level] of this.levels) {
      if (level.id === levelId) this.levels.set(key, { ...level, onHand, updatedAt: now });
    }
    return Promise.resolve();
  }

  setHeld(
    levelId: Uuid,
    { committed, reserved }: Pick<StockLevel, 'committed' | 'reserved'>,
    now: Date,
  ): Promise<void> {
    for (const [key, level] of this.levels) {
      if (level.id !== levelId) continue;
      this.levels.set(key, { ...level, committed, reserved, updatedAt: now });
    }
    return Promise.resolve();
  }

  activeReservations(cartId: Uuid): Promise<readonly ReservationRecord[]> {
    return Promise.resolve(
      this.reservations.filter((row) => row.cartId === cartId && row.status === 'active'),
    );
  }

  insertReservation(reservation: ReservationRecord): Promise<void> {
    this.reservations.push(reservation);
    return Promise.resolve();
  }

  settleReservations(ids: readonly Uuid[], status: ReservationRecord['status']): Promise<void> {
    this.reservations = this.reservations.map((row) =>
      ids.includes(row.id) ? { ...row, status } : row,
    );
    return Promise.resolve();
  }

  lowStockNotices(digestId: Uuid | null): Promise<readonly { readonly variantId: Uuid }[]> {
    return Promise.resolve(
      [...this.notices]
        .filter(([, digest]) => digestId === null || digest === digestId)
        .map(([variantId]) => ({ variantId })),
    );
  }

  noteLowStock(digestId: Uuid, variantIds: readonly Uuid[]): Promise<void> {
    for (const id of variantIds) this.notices.set(id, digestId);
    return Promise.resolve();
  }

  forgetLowStock(variantIds: readonly Uuid[]): Promise<void> {
    for (const id of variantIds) this.notices.delete(id);
    return Promise.resolve();
  }

  recordMovement(movement: MovementRecord): Promise<void> {
    this.movements.push(movement);
    return Promise.resolve();
  }

  committedTo(orderId: Uuid): Promise<readonly OrderCommitment[]> {
    const committed = new Map<string, OrderCommitment>();
    for (const { variantId, locationId, committedDelta, referenceId } of this.movements) {
      if (referenceId !== orderId) continue;
      const key = `${locationId}:${variantId}`;
      const quantity = (committed.get(key)?.quantity ?? 0) + committedDelta;
      committed.set(key, { variantId, locationId, quantity });
    }
    return Promise.resolve([...committed.values()].filter(({ quantity }) => quantity > 0));
  }

  listLevels(query: {
    locationId: Uuid;
    variantIds: readonly Uuid[] | null;
    after: Uuid | null;
    limit: number;
  }): Promise<readonly LevelRecord[]> {
    return Promise.resolve(
      [...this.levels.values()]
        .filter(
          (level) =>
            level.locationId === query.locationId &&
            (query.variantIds === null || query.variantIds.includes(level.variantId)) &&
            (query.after === null || level.variantId > query.after),
        )
        .sort((a, b) => (a.variantId < b.variantId ? -1 : 1))
        .slice(0, query.limit),
    );
  }

  listMovements(query: {
    locationId: Uuid | null;
    variantIds: readonly Uuid[] | null;
    after: CreatedPosition | null;
    limit: number;
  }): Promise<readonly MovementRecord[]> {
    return Promise.resolve(
      [...this.movements]
        .sort(newerFirst)
        .filter(
          (movement) =>
            (query.locationId === null || movement.locationId === query.locationId) &&
            (query.variantIds === null || query.variantIds.includes(movement.variantId)) &&
            (query.after === null || newerFirst(query.after, movement) > 0),
        )
        .slice(0, query.limit),
    );
  }
}

interface TestVariant extends VariantSettings {
  removed: boolean;
  readonly productTitle?: string;
  readonly title?: string;
  readonly sku?: string | null;
}

interface RecordedLevelEvent {
  readonly variantId: Uuid;
  readonly onHand: number;
  readonly actor: InventoryActor;
}

export interface InventoryTestbed {
  readonly deps: InventoryDependencies;
  readonly useCases: InventoryUseCases;
  readonly reservations: InventoryReservations;
  readonly clock: ManualClock;
  readonly inventory: InMemoryInventory;
  readonly variants: Map<Uuid, TestVariant>;
  readonly events: RecordedLevelEvent[];
  /** Whether the last `settings` call asked to lock the variants. */
  readonly locked: boolean[];
  /** A new variant of `productId`, tracked with `policy` unless told otherwise. */
  addVariant(
    productId: Uuid,
    options?: {
      readonly policy?: InventoryPolicy;
      readonly tracked?: boolean;
      readonly sku?: string;
    },
  ): Uuid;
  newId(): Uuid;
}

export const STAFF: InventoryActor = {
  type: 'user',
  id: '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid,
};

export function inventoryTestbed(): InventoryTestbed {
  const clock = manualClock(new Date('2026-12-09T10:00:00.000Z'));
  const generator = createUuidV7Generator({ clock });
  const newId = (): Uuid => generator.next();
  const inventory = new InMemoryInventory(newId);
  const variants = new Map<Uuid, TestVariant>();
  const events: RecordedLevelEvent[] = [];
  const locked: boolean[] = [];
  const deps: InventoryDependencies = {
    clock,
    ids: generator,
    inventory: () => inventory,
    variants: {
      labels: (ids) =>
        Promise.resolve(
          new Map(
            ids.flatMap((id) => {
              const variant = variants.get(id);
              return variant === undefined || variant.removed
                ? []
                : [
                    [
                      id,
                      {
                        productId: variant.productId,
                        productTitle: variant.productTitle ?? 'Product',
                        title: variant.title ?? 'Default',
                        sku: variant.sku ?? null,
                      },
                    ] as const,
                  ];
            }),
          ),
        ),
      settings: (ids, { lock }) => {
        locked.push(lock);
        return Promise.resolve(
          new Map(
            ids.flatMap((id) => {
              const variant = variants.get(id);
              return variant === undefined || variant.removed
                ? []
                : [[id, { ...variant }] as const];
            }),
          ),
        );
      },
      idsOfProduct: (productId, { includeRemoved }) =>
        Promise.resolve(
          [...variants.values()]
            .filter(
              (variant) => variant.productId === productId && (includeRemoved || !variant.removed),
            )
            .map(({ id }) => id)
            .sort(),
        ),
      idsBySku: (skus) =>
        Promise.resolve(
          new Map(
            skus.map((sku) => [
              sku,
              [...variants.values()]
                .filter((variant) => variant.sku === sku && !variant.removed)
                .map(({ id }) => id),
            ]),
          ),
        ),
    },
    events: {
      record: (level, actor) => {
        events.push({ variantId: level.variantId, onHand: level.onHand, actor });
        return Promise.resolve();
      },
    },
  };
  return {
    clock,
    inventory,
    variants,
    events,
    locked,
    newId,
    addVariant: (productId, options = {}) => {
      const id = newId();
      variants.set(id, {
        id,
        productId,
        tracked: options.tracked ?? true,
        policy: options.policy ?? 'deny',
        removed: false,
        ...(options.sku === undefined ? {} : { sku: options.sku }),
      });
      return id;
    },
    deps,
    useCases: createInventoryUseCases(deps),
    reservations: new InventoryReservations(deps),
  };
}
