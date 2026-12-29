// Rate limits of the API (API design §8; security §6.6): a token bucket per client, per store, in
// Valkey, so that every API process shares it. While Valkey is unreachable each process keeps its
// own buckets (system architecture §15): the limits keep holding, looser by the number of processes,
// instead of failing open or refusing every request.
import { createHash } from 'node:crypto';

import { isIP } from 'node:net';

import {
  type ApiSurface,
  completeCheckout,
  createPaymentSession,
  isRateLimited,
  type RouteContract,
  SHOPPER_IP_HEADER,
  storeScopeOf,
} from '@sb/contracts';
import type { Clock } from '@sb/core';

import { type ApiClient, bearerTokenOf } from '../tenant/api-clients.ts';
import type { StorefrontClient } from '../tenant/storefront-context.ts';
import { sessionTokenOf } from './session-token.ts';
import {
  type BucketState,
  type RateLimitVerdict,
  refillMs,
  takeToken,
  type TokenBucketRule,
  verdictOf,
} from './token-bucket.ts';

/**
 * The initial limits of API design §8, to be tuned from production data. The Auth API's attempt
 * limits (5 a minute per IP and per account, on sign-up, sign-in and password resets) are the
 * identity module's; this one bounds every request.
 */
export const RATE_LIMIT_RULES: Readonly<Partial<Record<ApiSurface, TokenBucketRule>>> =
  Object.freeze({
    auth: { ratePerSecond: 20, burst: 40 },
    admin: { ratePerSecond: 20, burst: 40 },
    platform: { ratePerSecond: 20, burst: 40 },
    storefront: { ratePerSecond: 50, burst: 100 },
    // A provider's notifications of every store come from its few addresses.
    webhooks: { ratePerSecond: 50, burst: 200 },
    // An app fetches tokens for every store it is in from its few addresses.
    oauth: { ratePerSecond: 20, burst: 100 },
  });

/** Changes of one cart, whichever client makes them (API design §8; P4-WP2). */
export const CART_CHANGE_RULE: TokenBucketRule = Object.freeze({ ratePerSecond: 10, burst: 20 });

/**
 * What the storefront server sends for one shopper, whose address it names: as generous as a
 * headless client's, since one address can be that of many shoppers behind a carrier's network.
 */
export const SHOPPER_RULE: TokenBucketRule = Object.freeze({ ratePerSecond: 50, burst: 100 });

/**
 * Attempts to pay or to order from one address in one store: each may hold stock, so a script must
 * not hold all of it. Loose enough for the many shoppers behind one mobile network's address.
 */
export const CHECKOUT_RULE: TokenBucketRule = Object.freeze({ ratePerSecond: 1, burst: 60 });

const CHECKOUT_ATTEMPTS: ReadonlySet<string> = new Set([
  createPaymentSession.operationId,
  completeCheckout.operationId,
]);

export interface RateLimiter {
  /** Takes a token from the bucket of `key`. */
  take(key: string, rule: TokenBucketRule): Promise<RateLimitVerdict>;
}

/** What the limits read of a request. */
export interface LimitedRequest {
  /** The client's address, as `TRUST_PROXY_HOPS` resolves it. */
  readonly ip: string;
  readonly headers: {
    readonly cookie?: string | undefined;
    readonly authorization?: string | undefined;
    readonly [SHOPPER_IP_HEADER]?: string | string[] | undefined;
  };
  readonly params: unknown;
}

/**
 * The bucket a request draws from, or `null` when its route is not limited. The client is the API
 * token this process knows (`api`), the session (per session) or, without one, the address (per IP); a route of a store has a bucket per
 * store and client, so that a client busy in one store does not slow it in another. Keys are
 * hashed: Valkey holds no address, token or store identifier.
 *
 * In the Storefront API a headless client draws from a bucket of its store and address. The
 * storefront server's few addresses are those of every shopper: what it sends for a shopper it
 * names draws from that shopper's bucket, and the rest, such as pages it renders, is not limited. A request whose credential this process does not know (`storefront`
 * is `null`) draws from its address's bucket, so that made-up keys find no fresh one.
 */
export function bucketOf(
  route: RouteContract,
  request: LimitedRequest,
  storefront: StorefrontClient | null = null,
  api: ApiClient | null = null,
): { readonly key: string; readonly rule: TokenBucketRule } | null {
  const rule = RATE_LIMIT_RULES[route.surface];
  if (rule === undefined || !isRateLimited(route)) return null;
  if (storeScopeOf(route) === 'storefront') {
    if (storefront?.kind === 'first_party') {
      const shopper = shopperOf(request, storefront);
      return shopper === null ? null : { key: bucketKey(route, shopper), rule: SHOPPER_RULE };
    }
    const subject = storefront === null ? '' : `store:${storefront.storeId}|`;
    return { key: bucketKey(route, `${subject}ip:${request.ip}`), rule };
  }
  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether a program sent the request; compares with no secret
  if (api !== null) {
    return { key: bucketKey(route, `store:${api.storeId}|api-token:${api.tokenId}`), rule };
  }
  // A cookie beside a token opens nothing, so it is not the client either.
  const token =
    bearerTokenOf(request.headers.authorization) === null || storeScopeOf(route) !== 'store-path'
      ? sessionTokenOf(request.headers.cookie, route.surface)
      : undefined;
  const client = token === undefined ? `ip:${request.ip}` : `session:${token}`;
  const storeId =
    storeScopeOf(route) === 'store-path' && typeof request.params === 'object'
      ? (Reflect.get(request.params ?? {}, 'storeId') as unknown)
      : undefined;
  const subject = typeof storeId === 'string' ? `store:${storeId}|${client}` : client;
  return { key: bucketKey(route, subject), rule };
}

/**
 * The second bucket a change to a cart draws from: the cart's own, on top of its client's. It is
 * the only one for the storefront server, which is not limited otherwise.
 */
export function cartBucketOf(
  route: RouteContract,
  request: Pick<LimitedRequest, 'params'>,
): { readonly key: string; readonly rule: TokenBucketRule } | null {
  if (route.cartToken !== true || route.method === 'GET') return null;
  const cartId: unknown = Reflect.get(Object(request.params), 'cartId');
  return typeof cartId === 'string'
    ? { key: bucketKey(route, `cart:${cartId}`), rule: CART_CHANGE_RULE }
    : null;
}

/**
 * The bucket an attempt to pay or to order draws from besides, for a shopper the storefront server
 * names. A headless client may itself be a server of many shoppers, so only its own limit holds.
 */
export function checkoutBucketOf(
  route: RouteContract,
  request: LimitedRequest,
  storefront: StorefrontClient | null,
): { readonly key: string; readonly rule: TokenBucketRule } | null {
  if (!CHECKOUT_ATTEMPTS.has(route.operationId)) return null;
  const shopper = storefront?.kind === 'first_party' ? shopperOf(request, storefront) : null;
  return shopper === null
    ? null
    : { key: bucketKey(route, `checkout:${shopper}`), rule: CHECKOUT_RULE };
}

/** The shopper of a store whose address the storefront server names, if it names one. */
function shopperOf(
  { headers }: LimitedRequest,
  { store }: Extract<StorefrontClient, { kind: 'first_party' }>,
): string | null {
  const named = headers[SHOPPER_IP_HEADER];
  return typeof named === 'string' && isIP(named) !== 0 ? `store:${store}|shopper:${named}` : null;
}

function bucketKey(route: RouteContract, subject: string): string {
  return `ratelimit:${route.surface}:${createHash('sha256').update(subject).digest('hex')}`;
}

/** The ioredis command used; an unreachable server rejects it at once. */
export interface ValkeyEval {
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

/**
 * `takeToken` on the bucket's hash in Valkey, atomically. The state expires once the bucket would
 * be full again, so idle clients cost nothing. Fractions are returned as a string: Lua numbers
 * would be truncated to integers.
 */
const TAKE_SCRIPT = `
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local state = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(state[1]) or burst
local at = tonumber(state[2]) or now
if now > at then
  tokens = math.min(burst, tokens + (now - at) * rate / 1000)
  at = now
end
local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', at)
redis.call('PEXPIRE', KEYS[1], math.ceil((burst - tokens) * 1000 / rate) + 1000)
return {allowed, tostring(tokens)}
`;

export class ValkeyRateLimiter implements RateLimiter {
  readonly #client: ValkeyEval;
  readonly #clock: Clock;
  readonly #fallback: RateLimiter;
  readonly #onFallback: (error: unknown) => void;

  constructor(
    client: ValkeyEval,
    clock: Clock,
    fallback: RateLimiter,
    onFallback: (error: unknown) => void = () => undefined,
  ) {
    this.#client = client;
    this.#clock = clock;
    this.#fallback = fallback;
    this.#onFallback = onFallback;
  }

  async take(key: string, rule: TokenBucketRule): Promise<RateLimitVerdict> {
    try {
      const reply = await this.#client.eval(
        TAKE_SCRIPT,
        1,
        key,
        rule.ratePerSecond,
        rule.burst,
        this.#clock.now().getTime(),
      );
      // Verified boundary: the script answers the verdict and the tokens left.
      const [allowed, tokens] = reply as [number, string];
      return verdictOf(Number(tokens), allowed === 1, rule);
    } catch (error) {
      this.#onFallback(error);
      return this.#fallback.take(key, rule);
    }
  }
}

export interface InProcessRateLimiterOptions {
  /** Buckets kept at most; the least recently used go first. */
  readonly maxBuckets?: number;
}

/** Buckets in the memory of one process: the fallback while Valkey is unreachable. */
export class InProcessRateLimiter implements RateLimiter {
  readonly #clock: Clock;
  readonly #maxBuckets: number;
  readonly #buckets = new Map<string, BucketState>();

  constructor(clock: Clock, options: InProcessRateLimiterOptions = {}) {
    this.#clock = clock;
    this.#maxBuckets = options.maxBuckets ?? 10_000;
  }

  /** How many buckets are held. */
  get size(): number {
    return this.#buckets.size;
  }

  take(key: string, rule: TokenBucketRule): Promise<RateLimitVerdict> {
    const now = this.#clock.now().getTime();
    const previous = this.#buckets.get(key);
    // A bucket full again is the same as no bucket.
    const live =
      previous !== undefined && now - previous.at < refillMs(previous.tokens, rule)
        ? previous
        : undefined;
    const { state, allowed } = takeToken(live, now, rule);
    // Delete first, so that the map's order is the order of use.
    this.#buckets.delete(key);
    this.#buckets.set(key, state);
    while (this.#buckets.size > this.#maxBuckets) {
      const oldest = this.#buckets.keys().next();
      if (oldest.done === true) break;
      this.#buckets.delete(oldest.value);
    }
    return Promise.resolve(verdictOf(state.tokens, allowed, rule));
  }
}
