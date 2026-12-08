// Attempt counting in Valkey, shared by every API process (API design §8). Each counter is one key
// that expires with its window. While Valkey is unreachable, counting falls back to the process
// (system architecture §15), so the limits keep holding, looser, instead of failing open or
// refusing every sign-in.
import { createHash } from 'node:crypto';

import type { AttemptLimiter, AttemptSubject, AttemptVerdict } from '../application/ports.ts';
import type { AttemptRule } from '../domain/abuse.ts';

/** The ioredis commands used; an unreachable server rejects them at once. */
export interface ValkeyCommands {
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
}

/** Counts a hit and starts the window on the first; answers the count and the time left. */
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

/** Counts a failure; each one extends the memory. */
const FAILURE_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ARGV[1])
return count
`;

/**
 * `ratelimit:auth:<kind>:<action>:<scope>:<sha256>`. The subject is hashed, so no IP address or
 * email is kept in Valkey; emails compare without case.
 */
export function attemptKey(kind: 'hits' | 'failures', subject: AttemptSubject): string {
  const value = subject.scope === 'account' ? subject.value.toLowerCase() : subject.value;
  const digest = createHash('sha256').update(value).digest('hex');
  return `ratelimit:auth:${kind}:${subject.action}:${subject.scope}:${digest}`;
}

export class ValkeyAttemptLimiter implements AttemptLimiter {
  readonly #client: ValkeyCommands;
  readonly #fallback: AttemptLimiter;
  readonly #onFallback: (error: unknown) => void;

  constructor(
    client: ValkeyCommands,
    fallback: AttemptLimiter,
    onFallback: (error: unknown) => void = () => undefined,
  ) {
    this.#client = client;
    this.#fallback = fallback;
    this.#onFallback = onFallback;
  }

  async hit(subject: AttemptSubject, rule: AttemptRule): Promise<AttemptVerdict> {
    try {
      const reply = await this.#client.eval(
        HIT_SCRIPT,
        1,
        attemptKey('hits', subject),
        rule.windowSeconds * 1_000,
      );
      // Verified boundary: the script answers a pair of integers.
      const [count, remainingMs] = reply as [number, number];
      const allowed = count <= rule.limit;
      return {
        allowed,
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(remainingMs / 1_000)),
      };
    } catch (error) {
      this.#onFallback(error);
      return this.#fallback.hit(subject, rule);
    }
  }

  async failures(subject: AttemptSubject): Promise<number> {
    try {
      return Number((await this.#client.get(attemptKey('failures', subject))) ?? 0);
    } catch (error) {
      this.#onFallback(error);
      return this.#fallback.failures(subject);
    }
  }

  async recordFailure(subject: AttemptSubject, memorySeconds: number): Promise<void> {
    try {
      await this.#client.eval(FAILURE_SCRIPT, 1, attemptKey('failures', subject), memorySeconds);
    } catch (error) {
      this.#onFallback(error);
      await this.#fallback.recordFailure(subject, memorySeconds);
    }
  }

  async clearFailures(subject: AttemptSubject): Promise<void> {
    // Cleared in both, so a failure counted during an outage does not outlive the success.
    await this.#fallback.clearFailures(subject);
    try {
      await this.#client.del(attemptKey('failures', subject));
    } catch (error) {
      this.#onFallback(error);
    }
  }
}
