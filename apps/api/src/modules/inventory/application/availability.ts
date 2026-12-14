// Whether shoppers can buy variants, for modules above inventory (P2-WP5: the search index). The
// variant's tracking and policy come from the catalog, its stock from every location's levels,
// and the rule is inventory's own (`sellable`). Read in the caller's open unit of work.
import type { Uuid } from '@sb/core';

import { sellable } from '../domain/stock.ts';
import type { InventoryDependencies, InventoryRepository } from './ports.ts';

/** Variants per query: a page of products can have more than PostgreSQL takes as parameters. */
const CHUNK = 5_000;

export class InventoryAvailability {
  readonly #variants: Pick<InventoryDependencies['variants'], 'settings'>;
  readonly #inventory: () => Pick<InventoryRepository, 'availableOf'>;

  constructor(
    variants: Pick<InventoryDependencies['variants'], 'settings'>,
    inventory: () => Pick<InventoryRepository, 'availableOf'>,
  ) {
    this.#variants = variants;
    this.#inventory = inventory;
  }

  /** For each live variant among `variantIds`: whether it can be bought. Others are absent. */
  async forSale(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, boolean>> {
    const forSale = new Map<Uuid, boolean>();
    for (let start = 0; start < variantIds.length; start += CHUNK) {
      const chunk = variantIds.slice(start, start + CHUNK);
      const settings = await this.#variants.settings(chunk, { lock: false });
      const available = await this.#inventory().availableOf([...settings.keys()]);
      for (const variant of settings.values()) {
        forSale.set(variant.id, sellable(available.get(variant.id) ?? 0, variant));
      }
    }
    return forSale;
  }
}
