// Injection tokens of the notifications module, internal to it.

/** The producer side of the `email` queue. */
export const NOTIFICATIONS_QUEUE = Symbol('NOTIFICATIONS_QUEUE');
/** The producer side of the `scheduled` queue, for the cleanup job of each store. */
export const NOTIFICATIONS_SCHEDULED_QUEUE = Symbol('NOTIFICATIONS_SCHEDULED_QUEUE');
/** What the use cases share: `NotificationDependencies`. */
export const NOTIFICATION_DEPENDENCIES = Symbol('NOTIFICATION_DEPENDENCIES');
