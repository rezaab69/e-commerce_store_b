// Injection tokens of the analytics module, internal to it but for the schedule.

/** The producer side of the `scheduled` queue, for each store's count. */
export const ANALYTICS_SCHEDULED_QUEUE = Symbol('ANALYTICS_SCHEDULED_QUEUE');
/** Removes every store's old records of consent (`EveryStoreProcessor`). */
export const CONSENT_CLEANUP_SCHEDULE = Symbol('CONSENT_CLEANUP_SCHEDULE');
/** Counts the visits of every store (`EveryStoreProcessor`). */
export const COUNT_VISITS_SCHEDULE = Symbol('COUNT_VISITS_SCHEDULE');
