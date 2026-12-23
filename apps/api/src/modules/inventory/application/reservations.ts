// Stock that payments and orders take (INV-004; commerce flows §6): held while a shopper pays,
// committed when the order is placed, released when the payment comes to nothing. For the checkout
// (P4-WP7), in its open unit of work.
//
// A variant that stops selling is never oversold: the levels are locked first, in variant order,
// and every line is decided on the locked rows before any is written, so concurrent checkouts of
// the last unit are decided one after another. A refusal writes nothing.
import {
  type AppError,
  appError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  invariant,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { availableOf } from '../domain/stock.ts';
import type {
  InventoryActor,
  InventoryDependencies,
  LevelRecord,
  ReservationRecord,
  VariantSettings,
} from './ports.ts';

interface StockLine {
  readonly variantId: Uuid;
  readonly quantity: number;
}

/** Whoever pays, the platform moves the stock: a guest has no identifier. */
const ACTOR: InventoryActor = Object.freeze({ type: 'system', id: null });

function insufficient(variantId: Uuid, available: number): AppError {
  return appError('insufficient_stock', 'Not enough stock is available for this order.', {
    meta: {
      variantId: encodeTypeId(ID_PREFIXES.variant, variantId),
      available: Math.max(0, available),
    },
  });
}

/** The units of each variant across the lines, in variant order. */
function unitsOf(lines: readonly StockLine[]): ReadonlyMap<Uuid, number> {
  const units = new Map<Uuid, number>();
  for (const { variantId, quantity } of lines) {
    units.set(variantId, (units.get(variantId) ?? 0) + quantity);
  }
  return new Map([...units].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export class InventoryReservations {
  readonly #deps: InventoryDependencies;

  constructor(deps: InventoryDependencies) {
    this.#deps = deps;
  }

  /** What the cart holds now, by variant. */
  async heldBy(cartId: Uuid): Promise<ReadonlyMap<Uuid, number>> {
    return unitsOf(await this.#deps.inventory().activeReservations(cartId, { lock: false }));
  }

  /**
   * Holds every line for the cart until its payment ends, or none: `insufficient_stock` names the
   * variant and what is left of it. The cart holds nothing yet.
   */
  async hold(
    payment: { readonly cartId: Uuid; readonly paymentSessionId: Uuid; readonly expiresAt: Date },
    lines: readonly StockLine[],
  ): Promise<Result<null, AppError>> {
    const units = unitsOf(lines);
    const { variants, levels } = await this.#lock([...units.keys()]);
    for (const [variantId, quantity] of units) {
      const variant = variants.get(variantId);
      if (variant === undefined) return err(insufficient(variantId, 0));
      const level = levels.get(variantId);
      if (!variant.tracked || variant.policy === 'continue') continue;
      const available = level === undefined ? 0 : availableOf(level);
      if (available < quantity) return err(insufficient(variantId, available));
    }
    const now = this.#deps.clock.now();
    for (const [variantId, quantity] of units) {
      const level = levels.get(variantId);
      if (variants.get(variantId)?.tracked !== true || level === undefined) continue;
      await this.#save({ ...level, reserved: level.reserved + quantity }, now);
      await this.#deps.inventory().insertReservation(
        {
          id: this.#deps.ids.next(),
          variantId,
          locationId: level.locationId,
          cartId: payment.cartId,
          paymentSessionId: payment.paymentSessionId,
          quantity,
          status: 'active',
          expiresAt: payment.expiresAt,
        },
        now,
      );
    }
    return ok(null);
  }

  /** Gives back what the cart holds; nothing when it holds nothing. */
  async release(cartId: Uuid, as: 'released' | 'expired'): Promise<void> {
    const held = await this.#deps.inventory().activeReservations(cartId, { lock: true });
    if (held.length === 0) return;
    const units = unitsOf(held);
    const { levels } = await this.#lock([...units.keys()]);
    const now = this.#deps.clock.now();
    for (const [variantId, quantity] of units) {
      const level = this.#levelOf(levels, variantId);
      await this.#save({ ...level, reserved: level.reserved - quantity }, now);
    }
    await this.#settle(held, as, now);
  }

  /**
   * Commits the lines to an order: what the cart holds, and whatever it does not hold (any more)
   * from what is available. When a variant that stops selling has too little, `refuse` writes
   * nothing; `oversell` commits it all the same, since the shopper has paid, and names it.
   */
  async commit(
    order: {
      readonly cartId: Uuid;
      readonly orderId: Uuid;
      readonly whenShort: 'refuse' | 'oversell';
    },
    lines: readonly StockLine[],
  ): Promise<Result<{ readonly oversold: readonly Uuid[] }, AppError>> {
    const held = await this.#deps.inventory().activeReservations(order.cartId, { lock: true });
    const holds = unitsOf(held);
    const units = unitsOf(lines);
    const { variants, levels } = await this.#lock(
      [...new Set([...holds.keys(), ...units.keys()])].sort(),
    );
    const oversold: Uuid[] = [];
    const changes: { readonly level: LevelRecord; readonly sold: number }[] = [];
    for (const [variantId, level] of levels) {
      const freed = { ...level, reserved: level.reserved - (holds.get(variantId) ?? 0) };
      const variant = variants.get(variantId);
      // One no longer tracked, or gone since the shopper paid, has no stock to commit.
      const sold = variant?.tracked === true ? (units.get(variantId) ?? 0) : 0;
      if (variant?.policy === 'deny' && availableOf(freed) < sold) {
        if (order.whenShort === 'refuse') return err(insufficient(variantId, availableOf(freed)));
        oversold.push(variantId);
      }
      changes.push({ level: { ...freed, committed: freed.committed + sold }, sold });
    }
    const now = this.#deps.clock.now();
    for (const { level, sold } of changes) {
      if (sold === 0 && !holds.has(level.variantId)) continue;
      await this.#save(level, now);
      if (sold === 0) continue;
      await this.#deps.inventory().recordMovement({
        id: this.#deps.ids.next(),
        variantId: level.variantId,
        locationId: level.locationId,
        kind: 'sale',
        onHandDelta: 0,
        committedDelta: sold,
        reason: null,
        referenceType: 'order',
        referenceId: order.orderId,
        actor: ACTOR,
        createdAt: now,
      });
    }
    await this.#settle(held, 'committed', now);
    return ok({ oversold });
  }

  /**
   * Frees what the order still has committed, when it is cancelled (commerce flows §6.2): to be
   * sold again, or, without `restock`, gone from the stock with the order. The ledger says how much
   * and where, so an order gives back what it took, once, whatever its variants became since.
   */
  releaseOrder(
    orderId: Uuid,
    { restock, actor }: { readonly restock: boolean; readonly actor: InventoryActor },
  ): Promise<void> {
    return this.#uncommit(orderId, null, { kind: 'cancel', leaves: !restock, actor });
  }

  /** As `releaseOrder`, for units that are refunded before they were sent (P4-WP9). */
  releaseUnits(
    orderId: Uuid,
    lines: readonly StockLine[],
    { restock, actor }: { readonly restock: boolean; readonly actor: InventoryActor },
  ): Promise<void> {
    return this.#uncommit(orderId, lines, { kind: 'cancel', leaves: !restock, actor });
  }

  /**
   * Units of the order were sent: what it has committed of them leaves the stock. Units that were
   * not tracked when they were sold move nothing.
   */
  fulfill(orderId: Uuid, lines: readonly StockLine[], actor: InventoryActor): Promise<void> {
    return this.#uncommit(orderId, lines, { kind: 'fulfillment', leaves: true, actor });
  }

  /** Units that came back can be sold again, at the store's location; tracked variants only. */
  async restock(orderId: Uuid, lines: readonly StockLine[], actor: InventoryActor): Promise<void> {
    const units = unitsOf(lines);
    if (units.size === 0) return;
    const { variants, levels } = await this.#lock([...units.keys()]);
    const now = this.#deps.clock.now();
    for (const [variantId, quantity] of units) {
      const level = levels.get(variantId);
      if (variants.get(variantId)?.tracked !== true || level === undefined) continue;
      await this.#moveForOrder(level, orderId, {
        kind: 'restock',
        onHandDelta: quantity,
        committedDelta: 0,
        actor,
        now,
      });
    }
  }

  /** Ends commitments of the order: all, or as many as there are of the units of `lines`. */
  async #uncommit(
    orderId: Uuid,
    lines: readonly StockLine[] | null,
    {
      kind,
      leaves,
      actor,
    }: {
      readonly kind: 'cancel' | 'fulfillment';
      /** Whether the units are gone from the stock too. */
      readonly leaves: boolean;
      readonly actor: InventoryActor;
    },
  ): Promise<void> {
    const inventory = this.#deps.inventory();
    const now = this.#deps.clock.now();
    const left = lines === null ? null : new Map(unitsOf(lines));
    const ending = (await inventory.committedTo(orderId)).flatMap((commitment) => {
      const wanted = left?.get(commitment.variantId) ?? (left === null ? Infinity : 0);
      const quantity = Math.min(commitment.quantity, wanted);
      left?.set(commitment.variantId, wanted - quantity);
      return quantity === 0 ? [] : [{ ...commitment, quantity }];
    });
    for (const [locationId, commitments] of Map.groupBy(ending, (each) => each.locationId)) {
      const variantIds = commitments.map(({ variantId }) => variantId).sort();
      // In the order every change of stock locks: the variants, then their levels.
      await this.#deps.variants.settings(variantIds, { lock: true });
      const levels = await inventory.lockLevels(locationId, variantIds);
      for (const { variantId, quantity } of commitments) {
        await this.#moveForOrder(this.#levelOf(levels, variantId), orderId, {
          kind,
          onHandDelta: leaves ? -quantity : 0,
          committedDelta: -quantity,
          actor,
          now,
        });
      }
    }
  }

  async #moveForOrder(
    level: LevelRecord,
    orderId: Uuid,
    move: {
      readonly kind: 'cancel' | 'fulfillment' | 'restock';
      readonly onHandDelta: number;
      readonly committedDelta: number;
      readonly actor: InventoryActor;
      readonly now: Date;
    },
  ): Promise<void> {
    const { now, ...movement } = move;
    const next = {
      ...level,
      onHand: level.onHand + move.onHandDelta,
      committed: level.committed + move.committedDelta,
    };
    if (move.onHandDelta !== 0) {
      await this.#deps.inventory().setOnHand(level.id, next.onHand, now);
    }
    await this.#save(next, now, move.actor);
    await this.#deps.inventory().recordMovement({
      ...movement,
      id: this.#deps.ids.next(),
      variantId: level.variantId,
      locationId: level.locationId,
      reason: null,
      referenceType: 'order',
      referenceId: orderId,
      createdAt: now,
    });
  }

  /** The variants' settings, then their levels at the store's location, locked in variant order. */
  async #lock(variantIds: readonly Uuid[]): Promise<{
    readonly variants: ReadonlyMap<Uuid, VariantSettings>;
    readonly levels: ReadonlyMap<Uuid, LevelRecord>;
  }> {
    const variants = await this.#deps.variants.settings(variantIds, { lock: true });
    const inventory = this.#deps.inventory();
    const location = await inventory.defaultLocation();
    // Provisioning gives every store one, and nothing deletes it.
    invariant(location !== null, 'The store has no default location');
    await inventory.ensureLevels(location.id, [...variants.keys()], this.#deps.clock.now());
    return { variants, levels: await inventory.lockLevels(location.id, variantIds) };
  }

  #levelOf(levels: ReadonlyMap<Uuid, LevelRecord>, variantId: Uuid): LevelRecord {
    const level = levels.get(variantId);
    invariant(level !== undefined, 'Stock that is held has its level');
    return level;
  }

  async #save(level: LevelRecord, now: Date, actor = ACTOR): Promise<void> {
    await this.#deps.inventory().setHeld(level.id, level, now);
    await this.#deps.events.record({ ...level, updatedAt: now }, actor, now);
  }

  async #settle(
    reservations: readonly ReservationRecord[],
    status: ReservationRecord['status'],
    now: Date,
  ): Promise<void> {
    await this.#deps.inventory().settleReservations(
      reservations.map(({ id }) => id),
      status,
      now,
    );
  }
}
