// The invalidation worker end to end (P3.9.3): a merchant's change becomes an event, the worker's
// subscriber and job mark its tags in Valkey, and the storefront's lookup script, the one the
// shared cache runs, then reports every answer kept before the change as stale. Real PostgreSQL
// and Valkey in containers; the storefront's side of the protocol is `@sb/contracts/shared-cache`.
import { cacheTags, etagOf } from '@sb/contracts';
import {
  ENTRY_KEY_PREFIX,
  LOOKUP_SCRIPT,
  microsOf,
  TAG_KEY_PREFIX,
  tagInvalidationKey,
} from '@sb/contracts/shared-cache';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

const { valkeyUrl } = inject('testServices');

/** The storefront must see a change within five seconds (NFR-PERF-10). */
const VISIBLE_WITHIN_MS = 5_000;

let harness: Harness;
let merchant: Merchant;
let valkey: Redis;

type Body = Record<string, unknown>;

async function admin(method: string, suffix: string, body: unknown, version?: unknown) {
  return harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    body,
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
}

/** What the storefront's lookup reads for an answer kept under `key`. */
async function lookup(key: string): Promise<{ latest: number; now: number; kept: boolean }> {
  const [data, latest, seconds, micros] = (await valkey.eval(
    LOOKUP_SCRIPT,
    1,
    ENTRY_KEY_PREFIX + key,
    TAG_KEY_PREFIX,
  )) as [string | null, string, string, string];
  return { latest: Number(latest), now: microsOf(seconds, micros), kept: data !== null };
}

/** Milliseconds until `tag` is invalidated after `since` (Valkey microseconds); fails past 15 s. */
async function invalidatedWithin(tag: Parameters<typeof tagInvalidationKey>[0], since: number) {
  const started = performance.now();
  for (;;) {
    const value = await valkey.get(tagInvalidationKey(tag));
    if (value !== null && Number(value) > since) return performance.now() - started;
    if (performance.now() - started > 15_000) throw new Error(`${tag} was not invalidated`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  harness = await startHarness();
  valkey = new Redis(valkeyUrl);
  merchant = await harness.merchantWithStore('cachefront');
});

afterAll(async () => {
  valkey.disconnect();
  await harness.close();
});

describe('the invalidation worker', () => {
  it('makes an answer kept before a price change stale within five seconds', async () => {
    const created = await admin('POST', '/products', {
      title: 'Desk lamp',
      status: 'active',
      variants: [{ price: { amount: 5_000 }, inventoryTracked: false }],
    });
    expect(created.status, created.text).toBe(201);
    const product = created.body as Body;
    const productId = String(product.id);
    const productTag = cacheTags.product(productId);
    const storeTag = cacheTags.store(merchant.storeId);
    // Let product.created's own invalidation pass first.
    await invalidatedWithin(productTag, 0);

    // The storefront kept the product's answer under its tags, after looking it up.
    const key = `test-${productId}`;
    const before = await lookup(key);
    await valkey.hset(ENTRY_KEY_PREFIX + key, { d: '{}', t: `${storeTag},${productTag}` });
    const kept = await lookup(key);
    expect(kept.kept).toBe(true);
    expect(kept.latest).toBeLessThan(before.now);

    const variants = product.variants as Body[];
    const changed = await admin(
      'PATCH',
      `/products/${productId}`,
      { variants: [{ id: variants[0]?.id, price: { amount: 6_500 } }] },
      product.version,
    );
    expect(changed.status, changed.text).toBe(200);
    const elapsed = await invalidatedWithin(productTag, before.now);

    expect(elapsed).toBeLessThan(VISIBLE_WITHIN_MS);
    // The answer kept before the change is now older than its tag's invalidation: stale.
    expect((await lookup(key)).latest).toBeGreaterThan(before.now);
  });

  it('drops everything of a store whose name changed', async () => {
    const since = (await lookup('none')).now;

    const renamed = await harness.call('PATCH', `/admin/v1/stores/${merchant.storeId}`, {
      cookie: merchant.cookie,
      body: { name: 'Cache Front' },
    });
    expect(renamed.status, renamed.text).toBe(200);

    expect(await invalidatedWithin(cacheTags.store(merchant.storeId), since)).toBeLessThan(
      VISIBLE_WITHIN_MS,
    );
  });

  it('leaves the tags of other resources alone', async () => {
    const untouched = cacheTags.product('prd_01jd2m3n5p7q9r1s3t5v7w9xyz');
    expect(await valkey.get(tagInvalidationKey(untouched))).toBeNull();
  });
});
