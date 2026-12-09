// Whether shoppers can buy variants, for modules above inventory (P2-WP5: the search index). The
// variant's tracking and policy come from the catalog, its stock from every location's levels,
// and the rule is inventory's own (`sellable`). Read in the caller's open unit of work.
import type { Uuid } from '@sb/core';

import { sellable } from '../domain/stock.ts';
import type { InventoryDependencies, InventoryRepository } from './ports.ts';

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
    if (variantIds.length === 0) return new Map();
    const settings = await this.#variants.settings(variantIds, { lock: false });
    const available = await this.#inventory().availableOf([...settings.keys()]);
    return new Map(
      [...settings.values()].map((variant) => [
        variant.id,
        sellable(available.get(variant.id) ?? 0, variant),
      ]),
    );
  }
}
