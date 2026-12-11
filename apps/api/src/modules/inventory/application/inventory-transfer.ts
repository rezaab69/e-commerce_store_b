// Inventory for the bulk module's imports and exports (INV-006; P2-WP7), exported by `index.ts`:
// the store's locations, its variants by SKU, setting a quantity on hand as a correction, and the
// levels of a location a page at a time. Each call runs in the caller's open unit of work; the
// caller checked `inventory:read` or `inventory:write` when the job was created.
import type { Uuid } from '@sb/core';
import { err, ok, type Result } from '@sb/core';

import { availableOf } from '../domain/stock.ts';
import type { InventoryUseCases } from './inventory.ts';
import type { InventoryActor, InventoryDependencies, LocationRecord } from './ports.ts';

const LOCATION_PAGE = 100;

export interface TransferLevel {
  readonly variantId: Uuid;
  readonly productTitle: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly onHand: number;
  readonly committed: number;
  readonly available: number;
}

export class InventoryTransfer {
  readonly #deps: InventoryDependencies;
  readonly #useCases: InventoryUseCases;

  constructor(deps: InventoryDependencies, useCases: InventoryUseCases) {
    this.#deps = deps;
    this.#useCases = useCases;
  }

  /** Every location of the store, oldest first. */
  async locations(): Promise<readonly LocationRecord[]> {
    const all: LocationRecord[] = [];
    for (;;) {
      const last = all.at(-1);
      const page = await this.#useCases.listLocations.execute({
        after: last === undefined ? null : { createdAt: last.createdAt, id: last.id },
        limit: LOCATION_PAGE,
      });
      all.push(...page);
      if (page.length < LOCATION_PAGE) return all;
    }
  }

  variantsBySku(skus: readonly string[]): Promise<ReadonlyMap<string, readonly Uuid[]>> {
    return this.#deps.variants.idsBySku(skus);
  }

  async liveVariants(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    return new Set((await this.#deps.variants.settings(ids, { lock: false })).keys());
  }

  /**
   * Sets a tracked variant's quantity on hand at the location, as a correction by `userId` (the
   * system without one). `unchanged` when it had that quantity already; the reason it could not
   * otherwise.
   */
  async setOnHand(
    locationId: Uuid,
    variantId: Uuid,
    onHand: number,
    userId: Uuid | null,
  ): Promise<Result<'changed' | 'unchanged', string>> {
    const [before] = await this.#deps.inventory().listLevels({
      locationId,
      variantIds: [variantId],
      after: null,
      limit: 1,
    });
    const actor: InventoryActor =
      userId === null ? { type: 'system', id: null } : { type: 'user', id: userId };
    const adjusted = await this.#useCases.adjustInventory.execute({
      locationId,
      reason: 'correction',
      changes: [{ variantId, change: { kind: 'set', onHand } }],
      actor,
    });
    if (!adjusted.ok) return err(adjusted.error.issues[0]?.message ?? adjusted.error.message);
    return ok(before?.onHand === onHand ? 'unchanged' : 'changed');
  }

  /** The levels of live variants at the location after variant `after`, in variant order. */
  async levels(
    locationId: Uuid,
    after: Uuid | null,
    limit: number,
  ): Promise<{ readonly levels: readonly TransferLevel[]; readonly last: Uuid | null }> {
    const page = await this.#useCases.listLevels.execute({
      locationId,
      productId: null,
      variantId: null,
      after,
      limit,
    });
    if (!page.ok) return { levels: [], last: null };
    return {
      levels: page.value.levels.map((level) => ({
        variantId: level.variantId,
        productTitle: level.label.productTitle,
        variantTitle: level.label.title,
        sku: level.label.sku,
        onHand: level.onHand,
        committed: level.committed,
        available: availableOf(level),
      })),
      last: page.value.hasMore ? page.value.last : null,
    };
  }
}
