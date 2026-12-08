import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  type BucketState,
  refillMs,
  takeToken,
  type TokenBucketRule,
  verdictOf,
} from './token-bucket.ts';

const ADMIN: TokenBucketRule = { ratePerSecond: 20, burst: 40 };

/** Takes `count` tokens at `now`, returning the last state and how many were allowed. */
function drain(
  state: BucketState | undefined,
  now: number,
  count: number,
  rule: TokenBucketRule = ADMIN,
): { state: BucketState | undefined; allowed: number } {
  let current = state;
  let allowed = 0;
  for (let index = 0; index < count; index += 1) {
    const step = takeToken(current, now, rule);
    current = step.state;
    if (step.allowed) allowed += 1;
  }
  return { state: current, allowed };
}

describe('takeToken', () => {
  it('allows a burst of `burst` requests at once, then refuses', () => {
    const { state, allowed } = drain(undefined, 1_000, 41);

    expect(allowed).toBe(40);
    expect(state?.tokens).toBe(0);
  });

  it('refills at the sustained rate, never beyond the burst', () => {
    const empty = drain(undefined, 0, 40).state;

    expect(drain(empty, 50, 2).allowed).toBe(1); // 50 ms at 20/s is one token
    expect(drain(empty, 500, 20).allowed).toBe(10);
    expect(drain(empty, 60_000, 100).allowed).toBe(40);
  });

  it('refills nothing when the clock goes backwards', () => {
    const empty = drain(undefined, 10_000, 40).state;

    expect(takeToken(empty, 9_000, ADMIN)).toEqual({
      state: { tokens: 0, at: 10_000 },
      allowed: false,
    });
  });

  it('never lets more through than the burst plus what the rate refilled', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 200 }),
        (gaps) => {
          let state: BucketState | undefined;
          let now = 0;
          let allowed = 0;
          for (const gap of gaps) {
            now += gap;
            const step = takeToken(state, now, ADMIN);
            state = step.state;
            if (step.allowed) allowed += 1;
            expect(state.tokens).toBeGreaterThanOrEqual(0);
            expect(state.tokens).toBeLessThanOrEqual(ADMIN.burst);
          }
          expect(allowed).toBeLessThanOrEqual(ADMIN.burst + Math.floor((now * 20) / 1_000));
        },
      ),
    );
  });
});

describe('verdictOf', () => {
  it('states the limit, the whole tokens left and when the bucket is full again', () => {
    expect(verdictOf(39, true, ADMIN)).toEqual({
      allowed: true,
      limit: 40,
      remaining: 39,
      resetSeconds: 1,
      retryAfterSeconds: 0,
    });
    expect(verdictOf(12.5, true, ADMIN)).toMatchObject({ remaining: 12, resetSeconds: 2 });
  });

  it('tells a refused request how long until a token is back, at least a second', () => {
    expect(verdictOf(0, false, ADMIN)).toMatchObject({
      allowed: false,
      remaining: 0,
      resetSeconds: 2,
      retryAfterSeconds: 1,
    });
    expect(verdictOf(0.2, false, { ratePerSecond: 0.1, burst: 5 })).toMatchObject({
      retryAfterSeconds: 8,
    });
  });
});

describe('refillMs', () => {
  it('is how long the bucket takes to be full again', () => {
    expect(refillMs(0, ADMIN)).toBe(2_000);
    expect(refillMs(40, ADMIN)).toBe(0);
  });
});
