// Modules that keep something per variant hear when a product's variants are saved, in the unit
// of work of the save, so what they keep commits with the variants (inventory's levels, P2-WP3).
// A listener must be idempotent: it hears every live variant of the product each time.
import type { Uuid } from '@sb/core';

export interface VariantListener {
  /** The live variants of a product just created, changed or duplicated. */
  saved(variantIds: readonly Uuid[]): Promise<void>;
}

export class VariantListenerRegistry implements VariantListener {
  readonly #listeners: VariantListener[] = [];

  register(listener: VariantListener): void {
    this.#listeners.push(listener);
  }

  async saved(variantIds: readonly Uuid[]): Promise<void> {
    for (const listener of this.#listeners) await listener.saved(variantIds);
  }
}
