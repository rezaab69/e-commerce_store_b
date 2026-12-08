// The token bucket of the API's rate limits (API design §8): a bucket holds at most `burst` tokens
// and refills at `ratePerSecond`; a request takes one, and is refused when none is left. The Valkey
// script in `rate-limit.ts` performs exactly this step on the shared state.

export interface TokenBucketRule {
  /** Tokens added per second: the sustained rate. */
  readonly ratePerSecond: number;
  /** The bucket's size: the requests allowed at once after a quiet period. */
  readonly burst: number;
}

export interface BucketState {
  /** Tokens left; fractional while refilling. */
  readonly tokens: number;
  /** Epoch milliseconds of the last refill. */
  readonly at: number;
}

/** What a request learns from the bucket, as the `RateLimit-*` and `Retry-After` headers say it. */
export interface RateLimitVerdict {
  readonly allowed: boolean;
  /** `RateLimit-Limit`: the bucket's size. */
  readonly limit: number;
  /** `RateLimit-Remaining`: whole tokens left after this request. */
  readonly remaining: number;
  /** `RateLimit-Reset`: seconds until the bucket is full again. */
  readonly resetSeconds: number;
  /** `Retry-After` of a refused request: seconds until a token is available; 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/**
 * Refills the bucket for the time since its last refill, then takes a token if there is one. A
 * clock that went backwards (another process's) refills nothing.
 */
export function takeToken(
  state: BucketState | undefined,
  now: number,
  rule: TokenBucketRule,
): { readonly state: BucketState; readonly allowed: boolean } {
  let tokens = state?.tokens ?? rule.burst;
  let at = state?.at ?? now;
  if (now > at) {
    tokens = Math.min(rule.burst, tokens + ((now - at) * rule.ratePerSecond) / 1_000);
    at = now;
  }
  const allowed = tokens >= 1;
  if (allowed) tokens -= 1;
  return { state: { tokens, at }, allowed };
}

/** The verdict a bucket's state gives, after `takeToken`. */
export function verdictOf(
  tokens: number,
  allowed: boolean,
  rule: TokenBucketRule,
): RateLimitVerdict {
  return {
    allowed,
    limit: rule.burst,
    remaining: Math.max(0, Math.floor(tokens)),
    resetSeconds: Math.ceil((rule.burst - tokens) / rule.ratePerSecond),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((1 - tokens) / rule.ratePerSecond)),
  };
}

/** Milliseconds until a bucket would be full again: how long its state is worth keeping. */
export function refillMs(tokens: number, rule: TokenBucketRule): number {
  return Math.ceil(((rule.burst - tokens) * 1_000) / rule.ratePerSecond);
}
