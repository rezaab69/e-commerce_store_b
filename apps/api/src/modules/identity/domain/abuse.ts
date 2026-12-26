// Abuse controls of the authentication endpoints (security §5.1, threat T2; API design §8): a
// limit on attempts per IP and per account, a delay that grows with recent failures, and a bot
// challenge once failures repeat.

export interface AttemptRule {
  readonly limit: number;
  readonly windowSeconds: number;
}

/** API design §8: 5 attempts per minute per IP and per account. */
export const AUTH_ATTEMPT_RULE: AttemptRule = Object.freeze({ limit: 5, windowSeconds: 60 });

/**
 * Codes of a second factor in an hour, beside the limit per minute: at most three codes out of a
 * million are right at any time, so guessing one would take years.
 */
export const CODE_ATTEMPT_RULE: AttemptRule = Object.freeze({ limit: 20, windowSeconds: 3_600 });

/** Failed sign-ins are remembered this long; a success forgets the account's. */
export const FAILURE_MEMORY_SECONDS = 15 * 60;

export const CHALLENGE_AFTER_FAILURES = 3;

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;

/** How long to wait before checking a password, given the recent failures. */
export function signInDelayMs(failures: number): number {
  if (failures < 2) return 0;
  return Math.min(FIRST_DELAY_MS * 2 ** (failures - 2), MAX_DELAY_MS);
}

export function challengeRequired(failures: number): boolean {
  return failures >= CHALLENGE_AFTER_FAILURES;
}
