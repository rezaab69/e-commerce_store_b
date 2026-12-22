// Injection tokens of the cart module, internal to it.

/** The producer side of the `scheduled` queue, for the cleanup job of each store. */
export const CART_SCHEDULED_QUEUE = Symbol('CART_SCHEDULED_QUEUE');
