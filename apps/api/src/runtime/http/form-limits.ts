// The limits on what shoppers send with a store's forms (CNT-006; threat T15): few from one address,
// and only so many to one store, since each reaches the merchant or the customer list. Token buckets
// of the API's rate limiter, shared by every process; keys are hashed.
import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';

import { parseKeyRing } from '@sb/contracts/signed-token';
import { appError, type Uuid } from '@sb/core';

import type { StorefrontCaller } from '../tenant/storefront-context.ts';
import { AppErrorException } from './problem-filter.ts';
import type { RateLimiter } from './rate-limit.ts';
import type { TokenBucketRule } from './token-bucket.ts';

export type ShopperForm = 'contact' | 'newsletter' | 'password' | 'review';

const HOUR = 3_600;

/** From one address to one store; an address may be that of many shoppers of one network. */
const PER_ADDRESS: TokenBucketRule = Object.freeze({ burst: 5, ratePerSecond: 10 / HOUR });

/** To one store from everybody: a flood stops here, whatever addresses it comes from. */
const PER_STORE: Readonly<Record<ShopperForm, TokenBucketRule>> = Object.freeze({
  contact: { burst: 30, ratePerSecond: 60 / HOUR },
  newsletter: { burst: 100, ratePerSecond: 600 / HOUR },
  // Behind the token of an order, so only shoppers of the store get this far (CAT-011).
  review: { burst: 100, ratePerSecond: 600 / HOUR },
  // The password of a store that is not open yet (TEN-007): many visitors, few guesses each.
  password: { burst: 100, ratePerSecond: 600 / HOUR },
});

/**
 * The shopper's address: the one the storefront server names, or that of a headless client. `null`
 * when the storefront server names none: its own is that of every shopper.
 */
export function shopperAddress(
  { context }: StorefrontCaller,
  clientIp: string,
  named: string | undefined,
): string | null {
  const firstParty = context.actor.kind === 'storefront' && context.actor.client === 'first_party';
  const ip = firstParty ? (named ?? '') : clientIp;
  return isIP(ip) === 0 ? null : ip;
}

/** The key of a bucket, which lives for minutes. */
function bucketKey(storeId: Uuid, ip: string): string {
  return createHash('sha256').update(`${storeId}|${ip}`).digest('hex');
}

const SENDER_PURPOSE = 'sb:form-sender:v1';

/**
 * Tells the senders of one store apart without keeping their address. There are few enough IPv4
 * addresses to try each against a plain hash, so it is an HMAC with a key the database never holds,
 * derived from the preview tokens' ring for this purpose alone.
 */
export function senderHash(keyRing: string, storeId: Uuid, ip: string): string {
  const [{ secret }] = parseKeyRing(keyRing);
  const key = createHmac('sha256', secret).update(SENDER_PURPOSE).digest();
  return createHmac('sha256', key).update(`${storeId}|${ip}`).digest('hex');
}

/** Ends the request with 429 once the address, or the whole store, has sent too much. */
export async function limitForm(
  limiter: RateLimiter,
  form: ShopperForm,
  storeId: Uuid,
  ip: string | null,
): Promise<void> {
  const buckets = [
    ...(ip === null
      ? []
      : [{ key: `ratelimit:form:${form}:${bucketKey(storeId, ip)}`, rule: PER_ADDRESS }]),
    { key: `ratelimit:form:${form}:store:${bucketKey(storeId, '')}`, rule: PER_STORE[form] },
  ];
  for (const { key, rule } of buckets) {
    const { allowed, retryAfterSeconds } = await limiter.take(key, rule);
    if (allowed) continue;
    throw new AppErrorException(
      appError('rate_limited', 'Too many messages. Wait before trying again.', {
        meta: { retryAfterSeconds },
      }),
    );
  }
}
