// Injection tokens of the payments module, internal to it.

/** The adapters of the process by name (`PaymentProviders`). */
export const PAYMENT_PROVIDER_ADAPTERS = Symbol('PAYMENT_PROVIDER_ADAPTERS');
/** The producer side of the `payments` queue. */
export const PAYMENTS_QUEUE = Symbol('PAYMENTS_QUEUE');
/** The producer side of the `scheduled` queue, for the nightly job of each store. */
export const PAYMENTS_SCHEDULED_QUEUE = Symbol('PAYMENTS_SCHEDULED_QUEUE');
