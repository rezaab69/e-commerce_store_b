// Injection tokens of the inventory module, internal to it.

/** The module's `InventoryUseCases`. */
export const INVENTORY_USE_CASES = Symbol('INVENTORY_USE_CASES');

/** Makes the job that tells a store what runs out, for every store (`EveryStoreProcessor`). */
export const LOW_STOCK_SCHEDULE = Symbol('LOW_STOCK_SCHEDULE');
