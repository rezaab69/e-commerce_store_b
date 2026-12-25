// Injection tokens of the catalog module, internal to it.

/** The module's `CatalogUseCases`. */
export const CATALOG_USE_CASES = Symbol('CATALOG_USE_CASES');

/** The module's `CollectionUseCases`. */
export const COLLECTION_USE_CASES = Symbol('COLLECTION_USE_CASES');

/** Makes the job that publishes drafts, for every store (`EveryStoreProcessor`). */
export const PUBLISH_PRODUCTS_SCHEDULE = Symbol('PUBLISH_PRODUCTS_SCHEDULE');
