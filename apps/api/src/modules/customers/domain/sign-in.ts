// A shopper's sign-in with a one-time code (security §5.2): six digits sent by email, valid for ten
// minutes, five attempts and one use; only the newest code of an email counts. The session that
// follows is of one store.

export const CODE_LIFETIME_MS = 10 * 60 * 1_000;
export const CODE_ATTEMPTS = 5;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1_000;

/** Codes and sessions are kept a day past their end, then deleted (security §11). */
export const RETENTION_MS = 24 * 60 * 60 * 1_000;

/**
 * How often codes may be asked for and tried: per email of a store, and per address. A code's own
 * five attempts stop guessing; these stop asking for code after code to guess again.
 */
export const SIGN_IN_LIMITS = Object.freeze({
  requestsPerEmail: { limit: 5, windowSeconds: 15 * 60 },
  requestsPerIp: { limit: 20, windowSeconds: 15 * 60 },
  attemptsPerIp: { limit: 30, windowSeconds: 15 * 60 },
});

export interface CodeState {
  /** Null until the worker has made the code it sends. */
  readonly codeHash: string | null;
  readonly attempts: number;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

/** Whether an attempt may be made on the code at all. */
export function isCodeOpen(code: CodeState, now: Date): code is CodeState & { codeHash: string } {
  return (
    code.codeHash !== null &&
    code.consumedAt === null &&
    code.attempts < CODE_ATTEMPTS &&
    code.expiresAt.getTime() > now.getTime()
  );
}

export function isSessionOpen(
  session: { readonly expiresAt: Date; readonly revokedAt: Date | null },
  now: Date,
): boolean {
  return session.revokedAt === null && session.expiresAt.getTime() > now.getTime();
}
