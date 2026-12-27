// The expected failures of the identity use cases, worded once, and the attempt limit they share.
// Messages never say whether an account exists (threat T20).
import { type AppError, appError, err, ok, type Result, validationError } from '@sb/core';

import { AUTH_ATTEMPT_RULE, CODE_ATTEMPT_RULE } from '../domain/abuse.ts';
import type { AttemptLimiter, AttemptSubject } from './ports.ts';

function rateLimited(retryAfterSeconds: number): AppError {
  return appError('rate_limited', 'Too many attempts. Wait a moment, then try again.', {
    meta: { retryAfterSeconds },
  });
}

/** The same answer for an unknown email, a wrong password and a disabled account. */
export const INVALID_CREDENTIALS = appError(
  'unauthenticated',
  'The email address or password is incorrect.',
);

export const NOT_SIGNED_IN = appError('unauthenticated', 'Sign in to continue.');

/** A visit of platform staff opens its store, and nothing of anybody's account. */
export const NOT_FOR_VISITS = appError(
  'unauthenticated',
  'A support visit opens its store alone, not accounts and organizations.',
);

/** The password was right; the browser has a cookie that waits for the code. */
export const MFA_REQUIRED = appError(
  'mfa_required',
  'Enter the code of your authenticator app to finish signing in.',
);

/** While the platform opens by steps; the admin offers the waitlist (P7.10.2). */
export const BY_INVITATION = appError('forbidden', 'New accounts are by invitation for now.', {
  meta: { reason: 'by_invitation' },
});

/** Sensitive actions; `method` is what the person has to enter. */
export function reauthenticationRequired(user: { readonly hasSecondFactor: boolean }): AppError {
  return appError('reauthentication_required', 'Confirm that it is you to do this.', {
    meta: { method: user.hasSecondFactor ? 'code' : 'password' },
  });
}

export const INCORRECT_CODE = validationError([
  {
    path: 'code',
    code: 'incorrect',
    message: 'This code is wrong, has expired or was already used.',
  },
]);

export const INCORRECT_PASSWORD = validationError([
  { path: 'password', code: 'incorrect', message: 'This password is incorrect.' },
]);

export const INVALID_LINK = validationError([
  {
    path: 'token',
    code: 'invalid_token',
    message: 'This link is invalid, has expired or was already used. Request a new one.',
  },
]);

export const CHALLENGE_REQUIRED = validationError([
  {
    path: 'challengeToken',
    code: 'challenge_required',
    message: 'Confirm that you are not a robot, then try again.',
  },
]);

/**
 * Counts one attempt for each subject against the Auth API's limit (API design §8). Every subject
 * is counted, so that a blocked IP keeps an account's count honest and the other way round.
 */
export async function admitAttempt(
  limiter: AttemptLimiter,
  subjects: readonly AttemptSubject[],
): Promise<Result<void, AppError>> {
  const verdicts = await Promise.all(
    subjects.map((subject) => limiter.hit(subject, AUTH_ATTEMPT_RULE)),
  );
  const blocked = verdicts.filter((verdict) => !verdict.allowed);
  if (blocked.length === 0) return ok(undefined);
  return err(rateLimited(Math.max(...blocked.map((verdict) => verdict.retryAfterSeconds))));
}

/** Counts one attempt at an account's second factor, by the minute and by the hour. */
export async function admitCode(
  limiter: AttemptLimiter,
  userId: string,
): Promise<Result<void, AppError>> {
  const minute = await admitAttempt(limiter, [
    { action: 'second_factor', scope: 'account', value: userId },
  ]);
  if (!minute.ok) return minute;
  const hour = await limiter.hit(
    { action: 'second_factor_hourly', scope: 'account', value: userId },
    CODE_ATTEMPT_RULE,
  );
  return hour.allowed ? ok(undefined) : err(rateLimited(hour.retryAfterSeconds));
}
