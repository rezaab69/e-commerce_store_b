// Lifetimes of sessions and of the single-use tokens sent by email (security §5.1).

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A session nobody has used for this long has ended. */
const SESSION_IDLE_TIMEOUT_MS = 7 * DAY_MS;

/** A session ends this long after sign-in, however often it is used. */
const SESSION_ABSOLUTE_LIFETIME_MS = 30 * DAY_MS;

/** `last_seen_at` is written at most this often, not on every request. */
const SESSION_TOUCH_INTERVAL_MS = 5 * MINUTE_MS;

export interface SessionTimes {
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
}

export interface SessionState extends SessionTimes {
  readonly revokedAt: Date | null;
}

export function newSessionTimes(now: Date): SessionTimes {
  return {
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_LIFETIME_MS),
  };
}

export function isSessionActive(session: SessionState, now: Date): boolean {
  return (
    session.revokedAt === null &&
    now < session.expiresAt &&
    now.getTime() < session.lastSeenAt.getTime() + SESSION_IDLE_TIMEOUT_MS
  );
}

/** Whether the session's last use should be recorded now. */
export function needsTouch(session: SessionTimes, now: Date): boolean {
  return now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}

/** Sessions last used at or before this moment have been idle too long. */
export function sessionIdleCutoff(now: Date): Date {
  return new Date(now.getTime() - SESSION_IDLE_TIMEOUT_MS);
}

export type EmailedTokenKind = 'email_verification' | 'password_reset';

const EMAILED_TOKEN_LIFETIME_MS: Readonly<Record<EmailedTokenKind, number>> = {
  email_verification: DAY_MS,
  password_reset: HOUR_MS,
};

export function emailedTokenExpiry(kind: EmailedTokenKind, now: Date): Date {
  return new Date(now.getTime() + EMAILED_TOKEN_LIFETIME_MS[kind]);
}

export interface EmailedTokenState {
  readonly kind: EmailedTokenKind;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
}

export function isEmailedTokenUsable(
  token: EmailedTokenState,
  kind: EmailedTokenKind,
  now: Date,
): boolean {
  return token.kind === kind && token.usedAt === null && now < token.expiresAt;
}
