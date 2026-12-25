// Injection tokens of the domains module, internal to it.

/** The producer side of the `scheduled` queue, for a look at domains out of turn. */
export const DOMAINS_QUEUE = Symbol('DOMAINS_QUEUE');
export const DOMAIN_PROVIDER = Symbol('DOMAIN_PROVIDER');
