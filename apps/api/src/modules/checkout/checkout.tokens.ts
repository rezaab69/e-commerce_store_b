/** Provides the BullMQ `Queue` in which the checkout settles payments. */
export const CHECKOUT_PAYMENTS_QUEUE = Symbol('CHECKOUT_PAYMENTS_QUEUE');

/** Provides the BullMQ `Queue` of the checkout's scheduled jobs. */
export const CHECKOUT_SCHEDULED_QUEUE = Symbol('CHECKOUT_SCHEDULED_QUEUE');
