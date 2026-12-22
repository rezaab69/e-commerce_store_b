// The nightly cleanup of a store's carts (P4.2.1; security §11): a cart without an email goes when it
// expires, an abandoned checkout (a cart with an email) 90 days after its last visit. Locked and
// completed carts are never deleted here: a payment or an order still needs them.
import type { Clock } from '@sb/core';

import type { CartRepository } from './ports.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long an abandoned checkout is kept after its last visit. */
const ABANDONED_CHECKOUT_RETENTION_DAYS = 90;

/** Carts deleted per batch. */
export const CLEANUP_BATCH = 1_000;

export interface CartCleanupDependencies {
  readonly clock: Clock;
  readonly carts: () => Pick<CartRepository, 'deleteExpired'>;
  /** How long a cart lives after its last visit. */
  readonly lifetimeDays: number;
}

export class CartCleanup {
  readonly #deps: CartCleanupDependencies;

  constructor(deps: CartCleanupDependencies) {
    this.#deps = deps;
  }

  /** One batch, in the open unit of work: answers how many carts went. */
  batch(): Promise<number> {
    const now = this.#deps.clock.now();
    const beyondExpiry = Math.max(0, ABANDONED_CHECKOUT_RETENTION_DAYS - this.#deps.lifetimeDays);
    return this.#deps
      .carts()
      .deleteExpired(now, new Date(now.getTime() - beyondExpiry * DAY_MS), CLEANUP_BATCH);
  }
}
