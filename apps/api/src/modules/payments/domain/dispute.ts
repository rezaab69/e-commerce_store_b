// Disputes of payments (PAY-010): a shopper asks their bank for the money back, and the bank decides.
import { type Money, moneyEquals } from '@sb/core';

export type DisputeStatus = 'needs_response' | 'under_review' | 'won' | 'lost';

export const isDecided = (status: DisputeStatus): boolean => status === 'won' || status === 'lost';

/** When it was decided: at the first word of it; a bank that looks again opens it again. */
export function closedAtOf(status: DisputeStatus, before: Date | null, now: Date): Date | null {
  return isDecided(status) ? (before ?? now) : null;
}

interface Facts {
  readonly status: DisputeStatus;
  readonly reason: string;
  readonly amount: Money;
  readonly respondBy: Date | null;
}

export function isAsReported(known: Facts, reported: Facts): boolean {
  return (
    known.status === reported.status &&
    known.reason === reported.reason &&
    moneyEquals(known.amount, reported.amount) &&
    known.respondBy?.getTime() === reported.respondBy?.getTime()
  );
}
