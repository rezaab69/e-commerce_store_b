// The expected failures of the identity use cases, worded once, and the attempt limit they share.
// Messages never say whether an account exists (threat T20).
import { type AppError, appError, err, ok, type Result, validationError } from '@sb/core';

import { AUTH_ATTEMPT_RULE } from '../domain/abuse.ts';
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
