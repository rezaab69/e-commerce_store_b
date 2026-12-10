// Inventory in the Admin API (API design §10.2; INV-001 to INV-003). The tenant interceptor admits
// the caller to the store, checks `inventory:read` or `inventory:write` and opens the store's unit
// of work (P1.3.1, P1.4.2), in which an adjustment's changes commit together or not at all.
import { Controller, Inject } from '@nestjs/common';
import {
  adjustInventory,
  listInventoryLevels,
  listInventoryMovements,
  listLocations,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, encodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { InventoryUseCases, LabelledLevel, LevelView } from '../application/inventory.ts';
import type { InventoryActor, LocationRecord, MovementRecord } from '../application/ports.ts';
import { INVENTORY_USE_CASES } from '../inventory.tokens.ts';

type LevelBody = RouteReplyBody<typeof adjustInventory, 200>['levels'][number];
type LevelListItemBody = RouteReplyBody<typeof listInventoryLevels, 200>['data'][number];
type MovementBody = RouteReplyBody<typeof listInventoryMovements, 200>['data'][number];
type LocationBody = RouteReplyBody<typeof listLocations, 200>['data'][number];

const LOCATION_SORT = 'createdAt:asc';
const LEVEL_SORT = 'variantId:asc';
const MOVEMENT_SORT = 'createdAt:desc';
const CREATED_POSITION = z.tuple([z.iso.datetime(), z.uuid()]);
const VARIANT_POSITION = z.tuple([z.uuid()]);

type Entity = 'product' | 'variant' | 'location';

const NAMES: Readonly<Record<Entity, string>> = {
  product: 'Product',
  variant: 'Variant',
  location: 'Location',
};

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
function uuidOf(entity: Entity, id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(NAMES[entity]));
  return decoded.value;
}

function optionalUuidOf(entity: Entity, id: string | undefined): Uuid | null {
  return id === undefined ? null : uuidOf(entity, id);
}

function actorOf(store: StoreContext): InventoryActor {
  return store.actor.kind === 'user'
    ? { type: 'user', id: store.actor.userId }
    : { type: 'system', id: null };
}

function locationBody(location: LocationRecord): LocationBody {
  return {
    id: encodeTypeId(ID_PREFIXES.location, location.id),
    name: location.name,
    isDefault: location.isDefault,
    isActive: location.isActive,
    createdAt: location.createdAt.toISOString(),
  };
}

function levelBody(level: LevelView): LevelBody {
  return {
    variantId: encodeTypeId(ID_PREFIXES.variant, level.variantId),
    locationId: encodeTypeId(ID_PREFIXES.location, level.locationId),
    onHand: level.onHand,
    committed: level.committed,
    reserved: level.reserved,
    available: level.available,
    tracked: level.tracked,
    inventoryPolicy: level.policy,
    availableForSale: level.availableForSale,
    updatedAt: level.updatedAt.toISOString(),
  };
}

function levelListItemBody(level: LabelledLevel): LevelListItemBody {
  return {
    ...levelBody(level),
    product: {
      id: encodeTypeId(ID_PREFIXES.product, level.label.productId),
      title: level.label.productTitle,
    },
    variant: { title: level.label.title, sku: level.label.sku },
  };
}

const ACTOR_PREFIXES = {
  user: ID_PREFIXES.user,
  shopper: ID_PREFIXES.customer,
  app: ID_PREFIXES.app,
} as const;

function movementBody(movement: MovementRecord): MovementBody {
  const { actor } = movement;
  return {
    variantId: encodeTypeId(ID_PREFIXES.variant, movement.variantId),
    locationId: encodeTypeId(ID_PREFIXES.location, movement.locationId),
    kind: movement.kind,
    onHandDelta: movement.onHandDelta,
    committedDelta: movement.committedDelta,
    reason: movement.reason,
    // References arrive with orders (P4); their types name their TypeID prefixes then.
    reference:
      movement.referenceType === null || movement.referenceId === null
        ? null
        : { type: movement.referenceType, id: movement.referenceId },
    actor:
      actor.type === 'system'
        ? { type: 'system', id: null }
        : { type: actor.type, id: encodeTypeId(ACTOR_PREFIXES[actor.type], actor.id) },
    createdAt: movement.createdAt.toISOString(),
  };
}

@Controller()
export class InventoryController {
  readonly #useCases: InventoryUseCases;

  constructor(@Inject(INVENTORY_USE_CASES) useCases: InventoryUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listLocations)
  async listLocations(
    @ContractInput() { query }: RouteInput<typeof listLocations>,
  ): Promise<RouteReplyBody<typeof listLocations, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LOCATION_SORT, CREATED_POSITION));
    const rows = await this.#useCases.listLocations.execute({
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
      limit: query.limit + 1,
    });
    const listed = pageOf(rows, query.limit, LOCATION_SORT, (location) => [
      location.createdAt.toISOString(),
      location.id,
    ]);
    return { data: listed.data.map(locationBody), page: listed.page };
  }

  @Endpoint(listInventoryLevels)
  async listInventoryLevels(
    @ContractInput() { query }: RouteInput<typeof listInventoryLevels>,
  ): Promise<RouteReplyBody<typeof listInventoryLevels, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LEVEL_SORT, VARIANT_POSITION));
    const page = orProblem(
      await this.#useCases.listLevels.execute({
        locationId: optionalUuidOf('location', query.locationId),
        productId: optionalUuidOf('product', query.productId),
        variantId: optionalUuidOf('variant', query.variantId),
        // Verified boundary: the cursor's schema checked that it is a UUID.
        after: after === null ? null : (after[0] as Uuid),
        limit: query.limit,
      }),
    );
    // The cursor names the last level read: a page can show fewer when variants left their product.
    const nextCursor =
      page.hasMore && page.last !== null ? encodeCursor(LEVEL_SORT, [page.last]) : null;
    return {
      data: page.levels.map(levelListItemBody),
      page: { nextCursor, hasMore: nextCursor !== null },
    };
  }

  @Endpoint(adjustInventory)
  async adjustInventory(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof adjustInventory>,
  ): Promise<RouteReplyBody<typeof adjustInventory, 200>> {
    const levels = orProblem(
      await this.#useCases.adjustInventory.execute({
        locationId: optionalUuidOf('location', body.locationId),
        reason: body.reason,
        changes: body.changes.map((change) => ({
          variantId: uuidOf('variant', change.variantId),
          change:
            'delta' in change
              ? { kind: 'delta', delta: change.delta }
              : { kind: 'set', onHand: change.onHand },
        })),
        actor: actorOf(store),
      }),
    );
    noteAudit({ reason: body.reason, variants: body.changes.length });
    return { levels: levels.map(levelBody) };
  }

  @Endpoint(listInventoryMovements)
  async listInventoryMovements(
    @ContractInput() { query }: RouteInput<typeof listInventoryMovements>,
  ): Promise<RouteReplyBody<typeof listInventoryMovements, 200>> {
    const after = orProblem(decodeCursor(query.cursor, MOVEMENT_SORT, CREATED_POSITION));
    const rows = orProblem(
      await this.#useCases.listMovements.execute({
        locationId: optionalUuidOf('location', query.locationId),
        productId: optionalUuidOf('product', query.productId),
        variantId: optionalUuidOf('variant', query.variantId),
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after: after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
        limit: query.limit + 1,
      }),
    );
    const listed = pageOf(rows, query.limit, MOVEMENT_SORT, (movement) => [
      movement.createdAt.toISOString(),
      movement.id,
    ]);
    return { data: listed.data.map(movementBody), page: listed.page };
  }
}
