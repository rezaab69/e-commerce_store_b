import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { AttemptSubject } from '../application/ports.ts';
import { InProcessAttemptLimiter } from './in-process-attempt-limiter.ts';
import { attemptKey, ValkeyAttemptLimiter, type ValkeyCommands } from './valkey-attempt-limiter.ts';

const rule = { limit: 2, windowSeconds: 60 };
const subject: AttemptSubject = { action: 'sign_in', scope: 'account', value: 'Ada@example.com' };

/** A Valkey that is down: every command fails, as ioredis does without an offline queue. */
const unreachable: ValkeyCommands = {
  eval: () => Promise.reject(new Error('Connection is closed.')),
  get: () => Promise.reject(new Error('Connection is closed.')),
  del: () => Promise.reject(new Error('Connection is closed.')),
};

describe('ValkeyAttemptLimiter', () => {
  it('keys counters by a hash of the subject, so no email address is stored in Valkey', () => {
    const key = attemptKey('hits', subject);

    expect(key).toMatch(/^ratelimit:auth:hits:sign_in:account:[0-9a-f]{64}$/);
    expect(key).not.toContain('example.com');
    expect(attemptKey('hits', { ...subject, value: 'ada@example.com' })).toBe(key);
  });

  it('reads the count and the time left from the script', async () => {
    const replies: unknown[] = [
      [1, 60_000],
      [3, 12_345],
    ];
    const client: ValkeyCommands = {
      eval: () => Promise.resolve(replies.shift()),
      get: () => Promise.resolve('4'),
      del: () => Promise.resolve(1),
    };
    const limiter = new ValkeyAttemptLimiter(
      client,
      new InProcessAttemptLimiter(manualClock('2026-11-22T10:00:00.000Z')),
    );

    await expect(limiter.hit(subject, rule)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    await expect(limiter.hit(subject, rule)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 13,
    });
    await expect(limiter.failures(subject)).resolves.toBe(4);
  });

  it('counts in the process while Valkey is unreachable, and reports it', async () => {
    const reported: unknown[] = [];
    const limiter = new ValkeyAttemptLimiter(
      unreachable,
      new InProcessAttemptLimiter(manualClock('2026-11-22T10:00:00.000Z')),
      (error) => reported.push(error),
    );

    await limiter.hit(subject, rule);
    await limiter.hit(subject, rule);
    await limiter.recordFailure(subject, 900);

    await expect(limiter.hit(subject, rule)).resolves.toMatchObject({ allowed: false });
    await expect(limiter.failures(subject)).resolves.toBe(1);
    await limiter.clearFailures(subject);
    await expect(limiter.failures(subject)).resolves.toBe(0);
    expect(reported.length).toBeGreaterThan(0);
  });
});
