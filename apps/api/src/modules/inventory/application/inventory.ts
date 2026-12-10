// The inventory use cases (commerce flows §6; INV-001 to INV-003): the default location, the levels
// of saved variants, adjustments and counts with a reason, and the lists. Every use case runs in
// the open unit of work of its store: an adjustment locks its variants against change and their
// levels against each other, decides every change before writing any, and writes each level, its
// ledger row and its event together, so the ledger always sums to the level (NFR-DATA-03).
import {
  type AppError,
  appError,
  encodeTypeId,
  type FieldIssue,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  type AdjustmentReason,
  applyStockChange,
  availableForSale,
  availableOf,
  type InventoryPolicy,
  type StockChange,
  type StockLevel,
} from '../domain/stock.ts';
import type {
  CreatedPosition,
  InventoryActor,
  InventoryDependencies,
  LevelRecord,
  LocationRecord,
  MovementRecord,
  VariantLabel,
} from './ports.ts';

/** The name of the location every store starts with; the merchant renames it from P9. */
export const DEFAULT_LOCATION_NAME = 'Default location';

const LOCATION_NOT_FOUND = notFoundError('Location');

/** A level with what the variant's settings make of it (P2.3.3). */
export interface LevelView extends LevelRecord {
  readonly available: number;
  readonly tracked: boolean;
  readonly policy: InventoryPolicy;
  readonly availableForSale: boolean;
}

function viewOf(
  level: LevelRecord,
  variant: { readonly tracked: boolean; readonly policy: InventoryPolicy },
): LevelView {
  return {
    ...level,
    available: availableOf(level),
    tracked: variant.tracked,
    policy: variant.policy,
    availableForSale: availableForSale(level, variant),
  };
}

abstract class InventoryUseCase {
  protected readonly deps: InventoryDependencies;

  constructor(deps: InventoryDependencies) {
    this.deps = deps;
  }

  /** The default location, created first if provisioning has not run yet. */
  protected async defaultLocation(): Promise<LocationRecord> {
    const inventory = this.deps.inventory();
    const found = await inventory.defaultLocation();
    if (found !== null) return found;
    await inventory.ensureDefaultLocation(
      { id: this.deps.ids.next(), name: DEFAULT_LOCATION_NAME },
      this.deps.clock.now(),
    );
    const created = await inventory.defaultLocation();
    if (created === null) throw new Error('The default location was not created');
    return created;
  }

  /** The location asked for, or the default one; `null` for one the store does not have. */
  protected async locationOf(id: Uuid | null): Promise<LocationRecord | null> {
    return id === null ? this.defaultLocation() : this.deps.inventory().findLocation(id);
  }
}

/** Provisioning's step: the store's default location (P2.3.1). Idempotent. */
class ProvisionDefaultLocation extends InventoryUseCase {
  async execute(): Promise<void> {
    await this.defaultLocation();
  }
}

/** Hears the catalog save a product: each live variant gets a level of zero where it has none. */
class VariantsSaved extends InventoryUseCase {
  async saved(variantIds: readonly Uuid[]): Promise<void> {
    if (variantIds.length === 0) return;
    const location = await this.defaultLocation();
    await this.deps.inventory().ensureLevels(location.id, variantIds, this.deps.clock.now());
  }
}

class ListLocations extends InventoryUseCase {
  execute(query: {
    readonly after: CreatedPosition | null;
    readonly limit: number;
  }): Promise<readonly LocationRecord[]> {
    return this.deps.inventory().listLocations(query.after, query.limit);
  }
}

interface InventoryChangeRequest {
  readonly variantId: Uuid;
  readonly change: StockChange;
}

interface AdjustmentRequest {
  /** The default location when null. */
  readonly locationId: Uuid | null;
  readonly reason: AdjustmentReason;
  readonly changes: readonly InventoryChangeRequest[];
  readonly actor: InventoryActor;
}

/** Behind `inventory:write`: up to 100 changes at one location, all or none (P2.3.2, P2.3.4). */
class AdjustInventory extends InventoryUseCase {
  async execute(request: AdjustmentRequest): Promise<Result<readonly LevelView[], AppError>> {
    const location = await this.locationOf(request.locationId);
    if (location?.isActive !== true) {
      return {
        ok: false,
        error: validationError([
          {
            path: 'locationId',
            code: 'not_found',
            message: 'Not an active location of this store.',
          },
        ]),
      };
    }
    const variantIds = request.changes.map(({ variantId }) => variantId);
    // Locked in identifier order: their policy holds until the unit ends.
    const variants = await this.deps.variants.settings(variantIds, { lock: true });
    const issues: FieldIssue[] = [];
    const seen = new Set<Uuid>();
    request.changes.forEach(({ variantId }, index) => {
      const path = `changes[${String(index)}].variantId`;
      const variant = variants.get(variantId);
      if (seen.has(variantId)) {
        issues.push({ path, code: 'duplicate', message: 'This variant is listed already.' });
      } else if (variant === undefined) {
        issues.push({ path, code: 'not_found', message: 'Not a variant of this store.' });
      } else if (!variant.tracked) {
        issues.push({
          path,
          code: 'not_tracked',
          message: 'Inventory is not tracked for this variant.',
        });
      }
      seen.add(variantId);
    });
    if (issues.length > 0) return { ok: false, error: validationError(issues) };

    const inventory = this.deps.inventory();
    const now = this.deps.clock.now();
    await inventory.ensureLevels(location.id, variantIds, now);
    const levels = await inventory.lockLevels(location.id, [...variantIds].sort());

    // Every change is decided on the locked levels before any is written.
    const decided: { level: LevelRecord; next: StockLevel; onHandDelta: number }[] = [];
    for (const [index, { variantId, change }] of request.changes.entries()) {
      const level = levels.get(variantId);
      const variant = variants.get(variantId);
      if (level === undefined || variant === undefined) {
        throw new Error(`The level of variant ${variantId} was not locked`);
      }
      const applied = applyStockChange(level, change, variant.policy);
      if (!applied.ok) {
        if (applied.error.kind === 'out_of_range') {
          return {
            ok: false,
            error: validationError([
              {
                path: `changes[${String(index)}]`,
                code: 'too_big',
                message: 'On hand would be beyond one billion either way.',
              },
            ]),
          };
        }
        return {
          ok: false,
          error: appError('insufficient_stock', 'Not enough stock is available for this change.', {
            meta: {
              variantId: encodeTypeId(ID_PREFIXES.variant, variantId),
              available: applied.error.available,
            },
          }),
        };
      }
      decided.push({ level, next: applied.value.level, onHandDelta: applied.value.onHandDelta });
    }

    const changed: LevelView[] = [];
    for (const { level, next, onHandDelta } of decided) {
      const variant = variants.get(level.variantId);
      if (variant === undefined) throw new Error(`Variant ${level.variantId} vanished`);
      if (onHandDelta === 0) {
        changed.push(viewOf(level, variant));
        continue;
      }
      const updated: LevelRecord = { ...level, onHand: next.onHand, updatedAt: now };
      await inventory.setOnHand(level.id, updated.onHand, now);
      await inventory.recordMovement({
        id: this.deps.ids.next(),
        variantId: level.variantId,
        locationId: level.locationId,
        kind: 'adjustment',
        onHandDelta,
        committedDelta: 0,
        reason: request.reason,
        referenceType: null,
        referenceId: null,
        actor: request.actor,
        createdAt: now,
      });
      await this.deps.events.record(updated, request.actor, now);
      changed.push(viewOf(updated, variant));
    }
    return ok(changed);
  }
}

/** The variants a filter names: a product's, one variant, or all (`null`). */
async function variantFilter(
  deps: InventoryDependencies,
  productId: Uuid | null,
  variantId: Uuid | null,
  includeRemoved: boolean,
): Promise<readonly Uuid[] | null> {
  if (productId === null) return variantId === null ? null : [variantId];
  const ofProduct = await deps.variants.idsOfProduct(productId, { includeRemoved });
  return variantId === null ? ofProduct : ofProduct.filter((id) => id === variantId);
}

interface LevelListQuery {
  readonly locationId: Uuid | null;
  readonly productId: Uuid | null;
  readonly variantId: Uuid | null;
  /** The variant after which the page starts. */
  readonly after: Uuid | null;
  readonly limit: number;
}

/** A level as the list shows it: with the names of its variant (P2.6.4). */
export interface LabelledLevel extends LevelView {
  readonly label: VariantLabel;
}

interface LevelPage {
  readonly levels: readonly LabelledLevel[];
  readonly hasMore: boolean;
  /** The last level read, from which the next page starts; levels of removed variants are read but not shown. */
  readonly last: Uuid | null;
}

/** Behind `inventory:read`: the levels of live variants at a location, in variant order. */
class ListLevels extends InventoryUseCase {
  async execute(query: LevelListQuery): Promise<Result<LevelPage, AppError>> {
    const location = await this.locationOf(query.locationId);
    if (location === null) return { ok: false, error: LOCATION_NOT_FOUND };
    const variantIds = await variantFilter(this.deps, query.productId, query.variantId, false);
    if (variantIds?.length === 0) return ok({ levels: [], hasMore: false, last: null });
    const rows = await this.deps.inventory().listLevels({
      locationId: location.id,
      variantIds,
      after: query.after,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const ids = page.map(({ variantId }) => variantId);
    const variants = await this.deps.variants.settings(ids, { lock: false });
    const labels = await this.deps.variants.labels(ids);
    return ok({
      levels: page.flatMap((level) => {
        const variant = variants.get(level.variantId);
        const label = labels.get(level.variantId);
        return variant === undefined || label === undefined
          ? []
          : [{ ...viewOf(level, variant), label }];
      }),
      hasMore: rows.length > query.limit,
      last: page.at(-1)?.variantId ?? null,
    });
  }
}

interface MovementListQuery {
  readonly locationId: Uuid | null;
  readonly productId: Uuid | null;
  readonly variantId: Uuid | null;
  readonly after: CreatedPosition | null;
  readonly limit: number;
}

/** Behind `inventory:read`: every change to stock, newest first (INV-003). */
class ListMovements extends InventoryUseCase {
  async execute(query: MovementListQuery): Promise<Result<readonly MovementRecord[], AppError>> {
    if (
      query.locationId !== null &&
      (await this.deps.inventory().findLocation(query.locationId)) === null
    ) {
      return { ok: false, error: LOCATION_NOT_FOUND };
    }
    // The history keeps the changes of variants that left their product.
    const variantIds = await variantFilter(this.deps, query.productId, query.variantId, true);
    if (variantIds?.length === 0) return ok([]);
    return ok(
      await this.deps.inventory().listMovements({
        locationId: query.locationId,
        variantIds,
        after: query.after,
        limit: query.limit,
      }),
    );
  }
}

/** What variants have available across locations: the stock of collection rules (CAT-005). */
class AvailableStock extends InventoryUseCase {
  availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>> {
    return this.deps.inventory().availableOf(variantIds);
  }
}

export interface InventoryUseCases {
  readonly provisionDefaultLocation: ProvisionDefaultLocation;
  readonly variantsSaved: VariantsSaved;
  readonly listLocations: ListLocations;
  readonly listLevels: ListLevels;
  readonly adjustInventory: AdjustInventory;
  readonly listMovements: ListMovements;
  readonly availableStock: AvailableStock;
}

export function createInventoryUseCases(deps: InventoryDependencies): InventoryUseCases {
  return {
    provisionDefaultLocation: new ProvisionDefaultLocation(deps),
    variantsSaved: new VariantsSaved(deps),
    listLocations: new ListLocations(deps),
    listLevels: new ListLevels(deps),
    adjustInventory: new AdjustInventory(deps),
    listMovements: new ListMovements(deps),
    availableStock: new AvailableStock(deps),
  };
}
