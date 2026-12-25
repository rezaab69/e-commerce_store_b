// Injection tokens of the cart module, internal to it.

/** The producer side of the `scheduled` queue, for the cleanup job of each store. */
/** Finds the abandoned checkouts of every store (`EveryStoreProcessor`). */
export const ABANDONED_CHECKOUTS_SCHEDULE = Symbol('ABANDONED_CHECKOUTS_SCHEDULE');
export const CART_SCHEDULED_QUEUE = Symbol('CART_SCHEDULED_QUEUE');
