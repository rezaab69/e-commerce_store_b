// What happens to a store that is not paid for (P7-WP3; BIL-005; TEN-006): a grace period after a
// trial or a period ended, reminders on the way, and then the end of the subscription, which takes
// the store out of service until somebody pays.
import { RENEWAL_NOTICE_DAYS, type SubscriptionTerms } from './subscription.ts';

/** The store goes on working this long after it was found unpaid. */
const GRACE_DAYS = 7;

const DAY = 24 * 60 * 60 * 1_000;

/** Days before the end of the trial, of the period and of the grace period. */
const TRIAL_NOTICE = 3;
const RENEWAL_LAST_NOTICE = 1;
const GRACE_LAST_NOTICE = 2;

export interface DunningTerms extends SubscriptionTerms {
  /** When it became `past_due`. */
  readonly pastDueAt: Date | null;
  readonly cancelAtPeriodEnd: boolean;
}

const shifted = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY);

/**
 * When the store stops. It counts from the day the platform noticed, not from the day the period
 * ended: whoever pays by hand gets the whole grace period even when the worker was down.
 */
export function graceEndsAt({ pastDueAt }: Pick<DunningTerms, 'pastDueAt'>): Date | null {
  return pastDueAt === null ? null : shifted(pastDueAt, GRACE_DAYS);
}

type ReminderKind =
  /** The trial ends in three days. */
  | 'trial_ending'
  /** The invoice of the next period is there. */
  | 'renewal_ready'
  /** The next period starts tomorrow, and is not paid. */
  | 'renewal_due'
  /** The trial or the period ended: the grace period runs. */
  | 'overdue'
  /** The store stops in two days. */
  | 'last_warning'
  /** The store has stopped. */
  | 'stopped';

export interface Reminder {
  readonly kind: ReminderKind;
  /** The date it is about: when the trial, the period or the grace period ends, or ended. */
  readonly date: Date;
}

/** Tells one reminder from the next, so that each is sent once. */
export const reminderKey = ({ date, kind }: Reminder): string => `${kind}@${date.toISOString()}`;

/**
 * The reminder that is right at `now`, or `null` when there is nothing to say. Only the latest: a
 * worker that was down for days sends one email, not all it missed.
 */
export function reminderAt(
  terms: DunningTerms,
  { hasRenewal, now }: { readonly hasRenewal: boolean; readonly now: Date },
): Reminder | null {
  const { cancelAtPeriodEnd, pastDueAt, periodEnd, status, trialEndsAt } = terms;
  const within = (date: Date, days: number): boolean => now >= shifted(date, -days);
  switch (status) {
    case 'trialing':
      return trialEndsAt !== null && within(trialEndsAt, TRIAL_NOTICE)
        ? { kind: 'trial_ending', date: trialEndsAt }
        : null;
    case 'active':
      if (periodEnd === null || cancelAtPeriodEnd || !hasRenewal) return null;
      return {
        kind: within(periodEnd, RENEWAL_LAST_NOTICE) ? 'renewal_due' : 'renewal_ready',
        date: periodEnd,
      };
    case 'past_due': {
      const date = graceEndsAt(terms);
      if (date === null) return null;
      return { kind: within(date, GRACE_LAST_NOTICE) ? 'last_warning' : 'overdue', date };
    }
    case 'canceled': {
      const date = graceEndsAt({ pastDueAt }) ?? periodEnd ?? trialEndsAt;
      return date === null ? null : { kind: 'stopped', date };
    }
  }
}

/** When something about the subscription happens next by itself; `null` when nothing will. */
export function nextLookAt(terms: DunningTerms, now: Date): Date | null {
  const { periodEnd, status, trialEndsAt } = terms;
  const graceEnd = graceEndsAt(terms);
  const moments: Date[] = [];
  if (status === 'trialing' && trialEndsAt !== null) {
    moments.push(shifted(trialEndsAt, -TRIAL_NOTICE), trialEndsAt);
  }
  if (status === 'active' && periodEnd !== null) {
    moments.push(
      shifted(periodEnd, -RENEWAL_NOTICE_DAYS),
      shifted(periodEnd, -RENEWAL_LAST_NOTICE),
      periodEnd,
    );
  }
  if (status === 'past_due' && graceEnd !== null) {
    moments.push(shifted(graceEnd, -GRACE_LAST_NOTICE), graceEnd);
  }
  if (moments.length === 0) return null;
  // A moment that passed without its effect, as while the bank takes a payment, is tried again.
  return moments.find((moment) => moment > now) ?? now;
}
