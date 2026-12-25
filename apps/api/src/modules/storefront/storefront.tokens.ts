export const STOREFRONT_KEYS = Symbol('STOREFRONT_KEYS');

/** The producer of the `bulk` queue, where product feeds are made. */
export const FEED_QUEUE = Symbol('FEED_QUEUE');
export const FEED_STORAGE = Symbol('FEED_STORAGE');
/** Asks for the feeds of every store (`EveryStoreProcessor`). */
export const PRODUCT_FEEDS_SCHEDULE = Symbol('PRODUCT_FEEDS_SCHEDULE');

/** The worker's producer of the `storefront-cache` queue. */
export const STOREFRONT_CACHE_QUEUE = Symbol('STOREFRONT_CACHE_QUEUE');
