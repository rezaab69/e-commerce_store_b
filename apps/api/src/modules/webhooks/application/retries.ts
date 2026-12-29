// When a delivery that failed is tried again, and when an address has failed for too long (API design
// §11.3). The waits grow threefold from half a minute to eight hours, and the last attempt is 48
// hours after the event: thirteen in all.
import { WEBHOOK_FAILING_DAYS, WEBHOOK_RETRY_HOURS, WEBHOOK_TEST_TOPIC } from '@sb/contracts';

const HOUR_MS = 3_600_000;
const FIRST_WAIT_MS = 30_000;
const LONGEST_WAIT_MS = 8 * HOUR_MS;

/** When to try again after `attempts` failed ones; null when that was the last. */
export function nextAttemptAt(
  delivery: { readonly topic: string; readonly createdAt: Date; readonly attempts: number },
  now: Date,
): Date | null {
  // Somebody is looking at a test: they send another.
  if (delivery.topic === WEBHOOK_TEST_TOPIC) return null;
  const end = delivery.createdAt.getTime() + WEBHOOK_RETRY_HOURS * HOUR_MS;
  if (now.getTime() >= end) return null;
  const wait = Math.min(FIRST_WAIT_MS * 3 ** (delivery.attempts - 1), LONGEST_WAIT_MS);
  return new Date(Math.min(now.getTime() + wait, end));
}

/** Whether nothing has arrived for so long that the webhook is switched off. */
export function failsForTooLong(failingSince: Date, now: Date): boolean {
  return now.getTime() - failingSince.getTime() >= WEBHOOK_FAILING_DAYS * 24 * HOUR_MS;
}
