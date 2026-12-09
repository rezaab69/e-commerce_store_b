// The search module's injection tokens.

/** The BullMQ `Queue` of `search-index`, for the module's producers. */
export const SEARCH_QUEUE = Symbol('SEARCH_QUEUE');
/** The worker's `ProductIndexing`. */
export const SEARCH_INDEXING = Symbol('SEARCH_INDEXING');
/** The worker's `SyncRequests`. */
export const SEARCH_SYNCS = Symbol('SEARCH_SYNCS');
