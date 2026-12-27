// Every store starts with a free trial that needs no payment method (BIL-002). The plan it runs on
// and its length are placeholders until the pricing decision D5 (P7).

/** The plan code a trial runs on: its latest version. */
export const TRIAL_PLAN_CODE = 'growth';

export const TRIAL_DAYS = 14;

/** `days` more, from its end, or from now when it is over already. */
export function extendedTrialEnd(end: Date | null, days: number, now: Date): Date {
  const from = end !== null && end > now ? end : now;
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1_000);
}

export function trialEndsAt(startedAt: Date): Date {
  return new Date(startedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1_000);
}
