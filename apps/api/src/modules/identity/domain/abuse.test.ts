import { describe, expect, it } from 'vitest';

import {
  AUTH_ATTEMPT_RULE,
  CHALLENGE_AFTER_FAILURES,
  challengeRequired,
  signInDelayMs,
} from './abuse.ts';

describe('abuse controls of the Auth API (API design §8; security §5.1)', () => {
  it('allows five attempts a minute per IP and per account', () => {
    expect(AUTH_ATTEMPT_RULE).toEqual({ limit: 5, windowSeconds: 60 });
  });

  it('does not slow down the first failure, then doubles the delay up to 8 seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 50].map(signInDelayMs)).toEqual([
      0, 0, 500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000,
    ]);
  });

  it('asks for a bot challenge after three failures', () => {
    expect(CHALLENGE_AFTER_FAILURES).toBe(3);
    expect(challengeRequired(2)).toBe(false);
    expect(challengeRequired(3)).toBe(true);
  });
});
