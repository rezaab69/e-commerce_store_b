import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { AttemptSubject } from '../application/ports.ts';
import { InProcessAttemptLimiter } from './in-process-attempt-limiter.ts';

const rule = { limit: 2, windowSeconds: 60 };
const fromIp: AttemptSubject = { action: 'sign_in', scope: 'ip', value: '192.0.2.1' };
const account: AttemptSubject = { action: 'sign_in', scope: 'account', value: 'ada@example.com' };

describe('InProcessAttemptLimiter', () => {
  it('allows the rule’s number of attempts per window, then says when to retry', async () => {
    const clock = manualClock('2026-11-22T10:00:00.000Z');
    const limiter = new InProcessAttemptLimiter(clock);

    await expect(limiter.hit(fromIp, rule)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    await limiter.hit(fromIp, rule);
    clock.advance(15_000);
    await expect(limiter.hit(fromIp, rule)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 45,
    });
    clock.advance(45_000);
    await expect(limiter.hit(fromIp, rule)).resolves.toMatchObject({ allowed: true });
  });

  it('counts each subject separately', async () => {
    const limiter = new InProcessAttemptLimiter(manualClock('2026-11-22T10:00:00.000Z'));

    await limiter.hit(fromIp, rule);
    await limiter.hit(fromIp, rule);

    await expect(limiter.hit(account, rule)).resolves.toMatchObject({ allowed: true });
    await expect(limiter.hit({ ...fromIp, action: 'sign_up' }, rule)).resolves.toMatchObject({
      allowed: true,
    });
  });

  it('remembers failures for their memory, and forgets them when cleared', async () => {
    const clock = manualClock('2026-11-22T10:00:00.000Z');
    const limiter = new InProcessAttemptLimiter(clock);

    await limiter.recordFailure(account, 900);
    await limiter.recordFailure(account, 900);
    await expect(limiter.failures(account)).resolves.toBe(2);
    await expect(limiter.failures(fromIp)).resolves.toBe(0);

    clock.advance(900_000);
    await expect(limiter.failures(account)).resolves.toBe(0);

    await limiter.recordFailure(account, 900);
    await limiter.clearFailures(account);
    await expect(limiter.failures(account)).resolves.toBe(0);
  });

  it('keeps a bounded number of subjects, dropping expired ones first', async () => {
    const clock = manualClock('2026-11-22T10:00:00.000Z');
    const limiter = new InProcessAttemptLimiter(clock, { maxSubjects: 3 });

    for (const value of ['a', 'b', 'c']) await limiter.hit({ ...fromIp, value }, rule);
    clock.advance(60_000);
    await limiter.hit({ ...fromIp, value: 'd' }, rule);

    expect(limiter.size).toBe(1);
  });

  it('drops the oldest subjects when none has expired', async () => {
    const limiter = new InProcessAttemptLimiter(manualClock('2026-11-22T10:00:00.000Z'), {
      maxSubjects: 2,
    });

    for (const value of ['a', 'b', 'c']) await limiter.hit({ ...fromIp, value }, rule);

    expect(limiter.size).toBe(2);
  });
});
