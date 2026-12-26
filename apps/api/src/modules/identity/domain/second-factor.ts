// Rules around the second factor (security §5.1): how long a proof of who somebody is counts for the
// sensitive actions, how long a sign-in may wait for its code, and the recovery codes.
/** Sensitive actions need a password or code entered at most this long ago. */
const STEP_UP_WINDOW_MS = 15 * 60_000;

/** A sign-in whose password was right waits this long for the code. */
export const MFA_PENDING_MS = 10 * 60_000;

/** Six digits come from an app; anything else is taken for a recovery code. */
export function isAppCode(code: string): boolean {
  return /^\d{6}$/.test(code.replaceAll(/\s/g, ''));
}

export function isRecentlyAuthenticated(authenticatedAt: Date, now: Date): boolean {
  return now.getTime() - authenticatedAt.getTime() < STEP_UP_WINDOW_MS;
}
