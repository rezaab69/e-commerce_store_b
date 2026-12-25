// Injection tokens of the reviews module.

/** Makes the job that asks for reviews, for every store (`EveryStoreProcessor`). */
export const REVIEW_REQUESTS_SCHEDULE = Symbol('REVIEW_REQUESTS_SCHEDULE');
