// The store lifecycle (TEN-006; system architecture §7.7): every status has a defined set of
// next statuses and anything else is refused (commerce flows principle 6). Billing (P7) moves
// stores between trial, active and past due; platform staff suspend and reinstate; owners close,
// and may reopen within 30 days, after which the store's data is deleted (security §9).
import { err, ok, type Result } from '@sb/core';

export type StoreStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'closed';

export const STORE_TRANSITIONS: Readonly<Record<StoreStatus, readonly StoreStatus[]>> =
  Object.freeze({
    trial: ['active', 'past_due', 'suspended', 'closed'],
    active: ['past_due', 'suspended', 'closed'],
    past_due: ['active', 'suspended', 'closed'],
    suspended: ['active', 'closed'],
    closed: ['active'],
  });

const REOPEN_WINDOW_MS = 30 * 24 * 3_600_000;

export interface StoreLifecycle {
  readonly status: StoreStatus;
  readonly closedAt: Date | null;
}

export interface StoreLifecycleChange extends StoreLifecycle {
  readonly statusChangedAt: Date;
}

export type TransitionError = 'invalid_transition' | 'reopen_window_passed';

export function transitionStore(
  store: StoreLifecycle,
  to: StoreStatus,
  now: Date,
): Result<StoreLifecycleChange, TransitionError> {
  if (!STORE_TRANSITIONS[store.status].includes(to)) return err('invalid_transition');
  if (
    store.status === 'closed' &&
    store.closedAt !== null &&
    now.getTime() - store.closedAt.getTime() >= REOPEN_WINDOW_MS
  ) {
    return err('reopen_window_passed');
  }
  return ok({ status: to, closedAt: to === 'closed' ? now : null, statusChangedAt: now });
}
