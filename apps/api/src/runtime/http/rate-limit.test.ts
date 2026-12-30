import {
  addCartLine,
  completeCheckout,
  createCart,
  createPaymentSession,
  createStore,
  getCart,
  getHealth,
  getStore,
  getStorefrontStore,
  type RouteContract,
  SHOPPER_IP_HEADER,
  signIn,
} from '@sb/contracts';
import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  bucketOf,
  CART_CHANGE_RULE,
  cartBucketOf,
  CHECKOUT_RULE,
  checkoutBucketOf,
  InProcessRateLimiter,
  RATE_LIMIT_RULES,
  SHOPPER_RULE,
  type ValkeyEval,
  ValkeyRateLimiter,
} from './rate-limit.ts';

const RULE = { ratePerSecond: 1, burst: 2 };

const HEADLESS_STORE = '0193c0a0-0000-7000-8000-00000000000c' as Uuid;
const firstParty = { kind: 'first_party', store: 'store_a' } as const;

function request(
  changes: {
    ip?: string;
    cookie?: string;
    params?: unknown;
    shopper?: string;
    authorization?: string;
  } = {},
) {
  return {
    ip: changes.ip ?? '203.0.113.7',
    headers: {
      cookie: changes.cookie,
      authorization: changes.authorization,
      [SHOPPER_IP_HEADER]: changes.shopper,
    },
    params: changes.params ?? {},
  };
}

describe('bucketOf (API design §8)', () => {
  const storeId = 'store_01jcz7m3k8e4rt5v6w7x8y9zab';

  it('gives a route of a store a bucket per store and session', () => {
    const cookie = '__Host-sb_session=token-a; theme=dark';
    const first = bucketOf(getStore, request({ cookie, params: { storeId } }));
    const otherStore = bucketOf(getStore, request({ cookie, params: { storeId: 'store_other' } }));
    const otherSession = bucketOf(
      getStore,
      request({ cookie: '__Host-sb_session=token-b', params: { storeId } }),
    );
    const otherAddress = bucketOf(
      getStore,
      request({ cookie, ip: '198.51.100.1', params: { storeId } }),
    );

    expect(first?.rule).toBe(RATE_LIMIT_RULES.admin);
    expect(first?.key).toMatch(/^ratelimit:admin:[0-9a-f]{64}$/);
    expect(otherStore?.key).not.toBe(first?.key);
    expect(otherSession?.key).not.toBe(first?.key);
    // The session is the client, wherever it calls from.
    expect(otherAddress?.key).toBe(first?.key);
  });

  it('gives each API token it knows a bucket per store, wherever it calls from (P8.1.4)', () => {
    const client = { storeId: HEADLESS_STORE, tokenId: HEADLESS_STORE, isApp: false };
    const params = { storeId };
    const known = bucketOf(getStore, request({ params }), null, client);
    const moved = bucketOf(getStore, request({ params, ip: '198.51.100.1' }), null, client);
    const other = bucketOf(getStore, request({ params }), null, {
      ...client,
      tokenId: '0193c0a0-0000-7000-8000-00000000000d' as Uuid,
    });

    expect(known?.rule).toBe(RATE_LIMIT_RULES.admin);
    expect(moved?.key).toBe(known?.key);
    expect(other?.key).not.toBe(known?.key);
  });

  it('counts an unknown token by its address, whatever cookie comes with it', () => {
    const params = { storeId };
    const plain = bucketOf(getStore, request({ params }));
    for (const cookie of [undefined, '__Host-sb_session=made-up']) {
      const guess = request({
        params,
        authorization: 'Bearer sbt_guess',
        ...(cookie === undefined ? {} : { cookie }),
      });
      expect(bucketOf(getStore, guess)?.key).toBe(plain?.key);
    }
  });

  it('counts a client without a session by its address', () => {
    const one = bucketOf(signIn, request());
    const same = bucketOf(signIn, request({ cookie: 'theme=dark' }));
    const other = bucketOf(signIn, request({ ip: '198.51.100.1' }));

    expect(one?.rule).toBe(RATE_LIMIT_RULES.auth);
    expect(same?.key).toBe(one?.key);
    expect(other?.key).not.toBe(one?.key);
  });

  it('gives an account route one bucket per client, whatever its parameters', () => {
    const cookie = '__Host-sb_session=token-a';

    expect(bucketOf(createStore, request({ cookie, params: { orgId: 'org_1' } }))?.key).toBe(
      bucketOf(createStore, request({ cookie, params: { orgId: 'org_2' } }))?.key,
    );
  });

  it('keeps no address, token or store in the key', () => {
    const key = bucketOf(
      getStore,
      request({ cookie: '__Host-sb_session=secret', params: { storeId } }),
    )?.key;

    expect(key).not.toMatch(/203\.0\.113\.7|secret|store_/);
  });

  it('counts headless clients by store and address, and unknown ones by address alone', () => {
    const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
    const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;
    const key = (storeId: Uuid | null, ip?: string) =>
      bucketOf(
        getStorefrontStore,
        request(ip === undefined ? {} : { ip }),
        storeId === null ? null : { kind: 'headless', storeId },
      )?.key;

    expect(key(storeA)).toBe(key(storeA));
    expect(new Set([key(storeA), key(storeB), key(storeA, '198.51.100.1'), key(null)]).size).toBe(
      4,
    );
    expect(bucketOf(getStorefrontStore, request(), firstParty)).toBeNull();
  });

  it('gives each shopper the storefront server names a bucket per store', () => {
    const key = (shopper: string, store = 'store_a') =>
      bucketOf(createCart, request({ shopper }), { kind: 'first_party', store })?.key;

    expect(bucketOf(createCart, request({ shopper: '198.51.100.9' }), firstParty)?.rule).toBe(
      SHOPPER_RULE,
    );
    expect(key('198.51.100.9')).toBe(key('198.51.100.9'));
    expect(
      new Set([key('198.51.100.9'), key('2001:db8::1'), key('198.51.100.9', 'store_b')]).size,
    ).toBe(3);
    expect(key('not an address')).toBeUndefined();
  });

  it('ignores the address a headless client claims for its shopper', () => {
    const client = { kind: 'headless', storeId: HEADLESS_STORE } as const;
    const key = (shopper?: string) =>
      bucketOf(createCart, request(shopper === undefined ? {} : { shopper }), client)?.key;

    expect(key('198.51.100.9')).toBe(key());
  });

  it('counts the attempts to pay or to order of a shopper together, apart from the rest', () => {
    const of = (route: RouteContract, shopper = '198.51.100.9') =>
      checkoutBucketOf(route, request({ shopper }), firstParty);

    expect(of(createPaymentSession)?.rule).toBe(CHECKOUT_RULE);
    expect(of(createPaymentSession)?.key).toBe(of(completeCheckout)?.key);
    expect(of(completeCheckout)?.key).not.toBe(of(completeCheckout, '198.51.100.10')?.key);
    expect(of(createCart)).toBeNull();
    // Without a proxy to believe, the storefront names no address.
    expect(checkoutBucketOf(completeCheckout, request(), firstParty)).toBeNull();
    expect(
      checkoutBucketOf(completeCheckout, request({ shopper: '198.51.100.9' }), {
        kind: 'headless',
        storeId: HEADLESS_STORE,
      }),
    ).toBeNull();
  });

  it('gives the changes of each cart a bucket of their own, and its reads none', () => {
    const add = (cartId: string) => cartBucketOf(addCartLine, request({ params: { cartId } }));

    expect(add('cart_a')?.rule).toBe(CART_CHANGE_RULE);
    expect(add('cart_a')?.key).toBe(add('cart_a')?.key);
    expect(add('cart_a')?.key).not.toBe(add('cart_b')?.key);
    expect(cartBucketOf(getCart, request({ params: { cartId: 'cart_a' } }))).toBeNull();
    expect(cartBucketOf(createCart, request())).toBeNull();
  });

  it('does not limit the system routes', () => {
    expect(bucketOf(getHealth, request())).toBeNull();
  });
});

describe('InProcessRateLimiter', () => {
  it('refuses once the burst is spent, and allows again as the bucket refills', async () => {
    const clock = manualClock('2026-12-08T10:00:00.000Z');
    const limiter = new InProcessRateLimiter(clock);

    const verdicts = [
      await limiter.take('k', RULE),
      await limiter.take('k', RULE),
      await limiter.take('k', RULE),
    ];
    clock.advance(1_000);
    const later = await limiter.take('k', RULE);

    expect(verdicts.map((verdict) => verdict.allowed)).toEqual([true, true, false]);
    expect(verdicts[2]).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetSeconds: 2,
      retryAfterSeconds: 1,
    });
    expect(later.allowed).toBe(true);
  });

  it('keeps each key apart, and at most `maxBuckets` of them', async () => {
    const limiter = new InProcessRateLimiter(manualClock('2026-12-08T10:00:00.000Z'), {
      maxBuckets: 2,
    });

    await limiter.take('a', RULE);
    await limiter.take('a', RULE);
    expect((await limiter.take('b', RULE)).allowed).toBe(true);
    await limiter.take('c', RULE);

    expect(limiter.size).toBe(2);
    // `a` was the least recently used: it starts over with a full bucket.
    expect((await limiter.take('a', RULE)).remaining).toBe(1);
  });

  it('forgets a bucket once it is full again', async () => {
    const clock = manualClock('2026-12-08T10:00:00.000Z');
    const limiter = new InProcessRateLimiter(clock);
    await limiter.take('k', RULE);
    await limiter.take('k', RULE);

    clock.advance(5_000);

    expect((await limiter.take('k', RULE)).remaining).toBe(1);
  });
});

describe('ValkeyRateLimiter', () => {
  const clock = manualClock('2026-12-08T10:00:00.000Z');

  it('runs the bucket step in Valkey and reads its verdict', async () => {
    const calls: unknown[][] = [];
    const valkey: ValkeyEval = {
      eval: (...args) => {
        calls.push(args);
        return Promise.resolve([1, '0.5']);
      },
    };
    const limiter = new ValkeyRateLimiter(valkey, clock, new InProcessRateLimiter(clock));

    const verdict = await limiter.take('ratelimit:admin:abc', RULE);

    expect(verdict).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetSeconds: 2,
      retryAfterSeconds: 0,
    });
    expect(calls[0]?.slice(1)).toEqual([1, 'ratelimit:admin:abc', 1, 2, clock.now().getTime()]);
  });

  it('falls back to the process while Valkey is unreachable, and says so', async () => {
    const failures: unknown[] = [];
    const valkey: ValkeyEval = { eval: () => Promise.reject(new Error('connection refused')) };
    const limiter = new ValkeyRateLimiter(valkey, clock, new InProcessRateLimiter(clock), (error) =>
      failures.push(error),
    );

    const verdicts = [
      await limiter.take('k', RULE),
      await limiter.take('k', RULE),
      await limiter.take('k', RULE),
    ];

    expect(verdicts.map((verdict) => verdict.allowed)).toEqual([true, true, false]);
    expect(failures).toHaveLength(3);
  });
});
