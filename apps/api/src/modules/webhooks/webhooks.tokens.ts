// Injection tokens of the webhooks module, internal to it but for the schedule and the fetcher.

/** The producer side of the `webhooks-out` queue. */
export const WEBHOOKS_QUEUE = Symbol('WEBHOOKS_QUEUE');
/** What sends the requests: an `OutboundFetcher`. Tests put one in its place that reaches them. */
export const WEBHOOK_FETCHER = Symbol('WEBHOOK_FETCHER');
/** Looks in every store for deliveries that should have been sent long ago. */
export const RESUME_WEBHOOKS_SCHEDULE = Symbol('RESUME_WEBHOOKS_SCHEDULE');
/** What the use cases of both processes need. */
export const WEBHOOK_DEPENDENCIES = Symbol('WEBHOOK_DEPENDENCIES');
