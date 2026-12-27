// The store lifecycle (TEN-006; system architecture §7.7): every status has a defined set of
// next statuses and anything else is refused (commerce flows principle 6). Billing (P7) moves
// stores between trial, active and past due, and stops those nobody paid for; platform staff suspend
// and reinstate; owners close, and may reopen within 30 days, after which the store's data is
// deleted (security §9).
import { err, ok, type Result } from '@sb/core';

export type StoreStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'closed';

export const STORE_TRANSITIONS: Readonly<Record<StoreStatus, readonly StoreStatus[]>> =
  Object.freeze({
    trial: ['active', 'past_due', 'suspended', 'closed'],
    active: ['past_due', 'suspended', 'closed'],
    past_due: ['active', 'suspended', 'closed'],
    suspended: ['active', 'closed'],
    closed: ['active', 'suspended'],
  });

const REOPEN_WINDOW_MS = 30 * 24 * 3_600_000;

/** Who stopped a store: `billing` lets it go when somebody pays, `platform` only by staff. */
export type StoreSuspender = 'billing' | 'platform';

/** From then on a closed store cannot be reopened, and its data is deleted. */
export function deletionAt(closedAt: Date): Date {
  return new Date(closedAt.getTime() + REOPEN_WINDOW_MS);
}

export interface StoreLifecycle {
  readonly status: StoreStatus;
  readonly closedAt: Date | null;
  readonly suspendedBy: StoreSuspender | null;
}

export interface StoreLifecycleChange extends StoreLifecycle {
  readonly statusChangedAt: Date;
}

export type TransitionError = 'invalid_transition' | 'reopen_window_passed';

export function transitionStore(
  store: StoreLifecycle,
  to: StoreStatus,
  now: Date,
  by: StoreSuspender = 'platform',
): Result<StoreLifecycleChange, TransitionError> {
  // Staff may take over a suspension that a payment would lift.
  const takesOver =
    store.status === 'suspended' &&
    to === 'suspended' &&
    store.suspendedBy === 'billing' &&
    by === 'platform';
  if (!takesOver && !STORE_TRANSITIONS[store.status].includes(to)) return err('invalid_transition');
  if (store.status === 'closed' && store.closedAt !== null && now >= deletionAt(store.closedAt)) {
    return err('reopen_window_passed');
  }
  return ok({
    status: to,
    closedAt: to === 'closed' ? now : null,
    // Closing keeps it, so that reopening is no way out of a suspension.
    suspendedBy: to === 'suspended' ? by : to === 'closed' ? store.suspendedBy : null,
    statusChangedAt: now,
  });
}
