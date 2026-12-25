// Telling a store what runs out (INV-005; P6.8.3), in its open unit of work: once a day, the
// variants that have fallen to their threshold since the last time. Each is told once, until it is
// above the threshold again.
import type { Uuid } from '@sb/core';

import type { InventoryDependencies, InventoryRepository, VariantLabel } from './ports.ts';

const PAGE = 1_000;
/** Named in one email; the rest are counted. */
const LOW_STOCK_ITEMS_MAX = 50;

/** The part of the catalog that says what to watch; a threshold belongs to the variant. */
interface WatchedVariants {
  /** Tracked variants with a threshold, in identifier order after `after`. */
  watched(
    after: Uuid | null,
    limit: number,
  ): Promise<readonly { readonly id: Uuid; readonly threshold: number }[]>;
  labels(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, VariantLabel>>;
}

export interface LowStockDependencies extends Pick<InventoryDependencies, 'clock' | 'ids'> {
  readonly inventory: () => Pick<
    InventoryRepository,
    'availableOf' | 'lowStockNotices' | 'noteLowStock' | 'forgetLowStock'
  >;
  readonly variants: WatchedVariants;
  /** `inventory.stock_low` into the outbox. */
  readonly told: (
    digest: { readonly id: Uuid; readonly variantIds: readonly Uuid[]; readonly count: number },
    now: Date,
  ) => Promise<void>;
}

export interface LowStockItem {
  readonly title: string;
  readonly variantTitle: string;
  readonly available: number;
}

export class LowStock {
  readonly #deps: LowStockDependencies;

  constructor(deps: LowStockDependencies) {
    this.#deps = deps;
  }

  /** How many variants the store is told of now. */
  async digest(): Promise<number> {
    const repository = this.#deps.inventory();
    const low = await this.#low();
    const noticed = new Set(
      (await repository.lowStockNotices(null)).map(({ variantId }) => variantId),
    );
    // Restocked, deleted or no longer watched: the next time is news.
    await repository.forgetLowStock([...noticed].filter((id) => !low.has(id)));
    const fresh = [...low].filter(([id]) => !noticed.has(id)).sort(([, a], [, b]) => a - b);
    if (fresh.length === 0) return 0;
    const now = this.#deps.clock.now();
    const id = this.#deps.ids.next();
    const variantIds = fresh.map(([variantId]) => variantId);
    await repository.noteLowStock(id, variantIds, now);
    await this.#deps.told(
      { id, variantIds: variantIds.slice(0, LOW_STOCK_ITEMS_MAX), count: variantIds.length },
      now,
    );
    return variantIds.length;
  }

  /** What a digest says as its email is written: whatever of it is still there, as it is now. */
  async digested(
    digestId: Uuid,
  ): Promise<{ readonly items: readonly LowStockItem[]; readonly count: number }> {
    const repository = this.#deps.inventory();
    const ids = (await repository.lowStockNotices(digestId)).map(({ variantId }) => variantId);
    const available = await repository.availableOf(ids);
    const labels = await this.#deps.variants.labels(ids);
    const items = [...labels]
      .map(([id, { productTitle, title }]) => ({
        title: productTitle,
        variantTitle: title,
        available: available.get(id) ?? 0,
      }))
      .sort((a, b) => a.available - b.available);
    return { items: items.slice(0, LOW_STOCK_ITEMS_MAX), count: items.length };
  }

  async #low(): Promise<ReadonlyMap<Uuid, number>> {
    const low = new Map<Uuid, number>();
    let after: Uuid | null = null;
    for (;;) {
      const page: Awaited<ReturnType<WatchedVariants['watched']>> =
        await this.#deps.variants.watched(after, PAGE);
      const available = await this.#deps.inventory().availableOf(page.map(({ id }) => id));
      for (const { id, threshold } of page) {
        const left = available.get(id) ?? 0;
        if (left <= threshold) low.set(id, left);
      }
      const last = page.at(-1);
      if (last === undefined || page.length < PAGE) return low;
      after = last.id;
    }
  }
}
