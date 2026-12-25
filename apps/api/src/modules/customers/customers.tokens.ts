// Injection tokens of the customers module, internal to it.

/** The producer side of the `email` queue, for the emails with a sign-in code. */
export const CUSTOMERS_EMAIL_QUEUE = Symbol('CUSTOMERS_EMAIL_QUEUE');
/** The producer side of the `scheduled` queue, for the cleanup job of each store. */
export const CUSTOMERS_SCHEDULED_QUEUE = Symbol('CUSTOMERS_SCHEDULED_QUEUE');
/** Counts the segments of every store (`EveryStoreProcessor`). */
export const SEGMENT_COUNTS_SCHEDULE = Symbol('SEGMENT_COUNTS_SCHEDULE');
export const SIGN_IN_LIMITER = Symbol('SIGN_IN_LIMITER');
