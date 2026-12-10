// The product list's stock filter (CAT-006): which variants have stock is inventory's to say, and
// the catalog never reads inventory's tables. Inventory provides the subquery over its own table
// (`StockedVariantsRegistry.provide`), and the catalog's list query uses it as one condition, in
// the same transaction and under the same row-level security.
import { invariant, type Uuid } from '@sb/core';
import type { SQL } from 'drizzle-orm';

/** A subquery of one column: the store's variants with stock available, over every location. */
export type StockedVariantsSubquery = (storeId: Uuid) => SQL;

export class StockedVariantsRegistry {
  #source: StockedVariantsSubquery | null = null;

  provide(source: StockedVariantsSubquery): void {
    invariant(this.#source === null, 'Two modules provide the stock of variants');
    this.#source = source;
  }

  subquery(storeId: Uuid): SQL {
    invariant(this.#source !== null, 'No module provides the stock of variants');
    return this.#source(storeId);
  }
}
