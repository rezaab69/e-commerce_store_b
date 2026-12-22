// Injection tokens of the customers module, internal to it.

/** The producer side of the `email` queue, for the emails with a sign-in code. */
export const CUSTOMERS_EMAIL_QUEUE = Symbol('CUSTOMERS_EMAIL_QUEUE');
/** The producer side of the `scheduled` queue, for the cleanup job of each store. */
export const CUSTOMERS_SCHEDULED_QUEUE = Symbol('CUSTOMERS_SCHEDULED_QUEUE');
export const SIGN_IN_LIMITER = Symbol('SIGN_IN_LIMITER');
export const SIGN_IN_CODE_SENDER = Symbol('SIGN_IN_CODE_SENDER');
