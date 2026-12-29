// The rules of a store's subscription (ADR-025; BIL-003): what choosing a plan does and when, how
// long a period is, and what a paid invoice makes of the subscription.
export type BillingInterval = 'month' | 'year';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled';

export interface SubscriptionTerms {
  readonly status: SubscriptionStatus;
  readonly interval: BillingInterval | null;
  readonly trialEndsAt: Date | null;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
}

/** A partner's store to build in is never asked to pay (ADR-027). */
export function hasEndlessTrial({
  status,
  trialEndsAt,
}: Pick<SubscriptionTerms, 'status' | 'trialEndsAt'>): boolean {
  return status === 'trialing' && trialEndsAt === null;
}

export interface Period {
  readonly start: Date;
  readonly end: Date;
}

/** The renewal's invoice is made this long before the period ends. */
export const RENEWAL_NOTICE_DAYS = 7;

const DAY = 24 * 60 * 60 * 1_000;

/**
 * The same day of the next month or year, at the same time (UTC); the last day of a shorter month.
 * `anchorDay` is the day of the month the subscription started, so that one from January 31 ends on
 * February 28 and then on March 31.
 */
export function periodAfter(start: Date, interval: BillingInterval, anchorDay: number): Period {
  const months = interval === 'month' ? 1 : 12;
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + months;
  // Day 0 of the month after is the last day of the month.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const end = new Date(start);
  end.setUTCDate(1);
  end.setUTCFullYear(year, month, Math.min(anchorDay, lastDay));
  return { start, end };
}

export type ChangeEffect =
  /** What the store has already, and pays for. */
  | 'none'
  /** The first paid period, from a trial or after a subscription that ended. */
  | 'start'
  /** A dearer plan for the rest of the period. */
  | 'upgrade'
  /** A year now, less what is left of the month. */
  | 'interval'
  /** The next period. */
  | 'at_period_end';

interface Choice {
  readonly planId: string;
  readonly interval: BillingInterval;
  /** The price of a period at that interval, in minor units of the plans' one currency. */
  readonly price: number;
}

/** What choosing `next` does to a subscription that has `current`. */
export function effectOf(
  terms: SubscriptionTerms,
  current: Choice | null,
  next: Choice,
  now: Date,
): ChangeEffect {
  const running =
    (terms.status === 'active' || terms.status === 'past_due') &&
    terms.periodEnd !== null &&
    terms.periodEnd.getTime() > now.getTime();
  if (!running || current === null) return 'start';
  if (current.interval !== next.interval) {
    return next.interval === 'year' ? 'interval' : 'at_period_end';
  }
  if (current.planId === next.planId) return 'none';
  return next.price > current.price ? 'upgrade' : 'at_period_end';
}

/**
 * When a first period starts: now, or when the trial ends, so that no trial day is paid for. A
 * period that was not paid in time starts where the one before ended: the days since were used.
 */
export function firstPeriodStart(terms: SubscriptionTerms, now: Date): Date {
  if (terms.status === 'past_due' && terms.periodEnd !== null) return terms.periodEnd;
  return terms.status === 'trialing' &&
    terms.trialEndsAt !== null &&
    terms.trialEndsAt.getTime() > now.getTime()
    ? terms.trialEndsAt
    : now;
}

/** Whether the invoice of the next period should be there. */
export function renewalIsDue(periodEnd: Date, now: Date): boolean {
  return periodEnd.getTime() - now.getTime() <= RENEWAL_NOTICE_DAYS * DAY;
}
