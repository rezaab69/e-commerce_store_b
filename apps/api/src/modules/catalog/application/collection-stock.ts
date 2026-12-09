// Stock for collection rules (CAT-005): the inventory module, above the catalog, provides it in the
// worker (`CollectionStockRegistry.provide`), so that the catalog never imports inventory.
import { invariant, type Uuid } from '@sb/core';

import type { CollectionStock } from './collection-ports.ts';

export class CollectionStockRegistry implements CollectionStock {
  #source: CollectionStock | null = null;

  provide(source: CollectionStock): void {
    invariant(this.#source === null, 'Two modules provide stock to collections');
    this.#source = source;
  }

  availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>> {
    invariant(this.#source !== null, 'No module provides stock to collections');
    return this.#source.availableOf(variantIds);
  }
}
