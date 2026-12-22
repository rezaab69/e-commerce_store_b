// The limits on asking for codes and trying them (security §5.2), as token buckets of the API's rate
// limiter: shared by every process through Valkey, and counted in the process while it is
// unreachable. Keys are hashed: Valkey holds neither an email nor an address.
import { createHash } from 'node:crypto';

import type { RateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { AttemptRule, SignInLimiter } from '../application/ports.ts';

export class BucketSignInLimiter implements SignInLimiter {
  readonly #buckets: RateLimiter;

  constructor(buckets: RateLimiter) {
    this.#buckets = buckets;
  }

  async hit(
    { action, scope, value }: Parameters<SignInLimiter['hit']>[0],
    { limit, windowSeconds }: AttemptRule,
  ): Promise<number | null> {
    const digest = createHash('sha256').update(value).digest('hex');
    const { allowed, retryAfterSeconds } = await this.#buckets.take(
      `ratelimit:customer-sign-in:${action}:${scope}:${digest}`,
      { burst: limit, ratePerSecond: limit / windowSeconds },
    );
    return allowed ? null : retryAfterSeconds;
  }
}
