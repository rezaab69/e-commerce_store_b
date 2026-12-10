/** The bulk module's request-side use cases, in the HTTP process. */
export const BULK_JOB_USE_CASES = Symbol('BULK_JOB_USE_CASES');

/** Every use case of the bulk module, in the worker. */
export const BULK_USE_CASES = Symbol('BULK_USE_CASES');

/** The producer of the `bulk` queue. */
export const BULK_QUEUE = Symbol('BULK_QUEUE');
