import { cacheTags } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { CdnProvider } from '../application/ports.ts';
import { invalidateCacheJob } from './cache-jobs.ts';
import { NoCdn } from './no-cdn.ts';
import { ValkeyTagInvalidator } from './valkey-tag-invalidator.ts';

describe('ValkeyTagInvalidator', () => {
  it('marks every tag in one script, remembered for two hours', async () => {
    const evalScript = vi.fn(() => Promise.resolve('1765000000000000'));
    const publish = vi.fn(() => Promise.resolve(1));
    await new ValkeyTagInvalidator({ eval: evalScript, publish }).invalidate([
      'product:prd_1',
      'store:store_1',
    ]);

    expect(evalScript).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('TIME')"),
      2,
      'sfc:tag:product:prd_1',
      'sfc:tag:store:store_1',
      '7200',
    );
    // Told once marked, for the storefront's host map (P5.7.5).
    expect(publish).toHaveBeenCalledWith('sfc:invalidated', '["product:prd_1","store:store_1"]');
    expect(evalScript.mock.invocationCallOrder[0]).toBeLessThan(
      publish.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('asks nothing for no tags', async () => {
    const evalScript = vi.fn();
    await new ValkeyTagInvalidator({ eval: evalScript, publish: vi.fn() }).invalidate([]);
    expect(evalScript).not.toHaveBeenCalled();
  });
});

describe('the invalidation job', () => {
  it('takes the tags of every kind there is', () => {
    const id = encodeTypeId('store', createUuidV7Generator().next());
    const tags = Object.values(cacheTags).map((tagOf) => tagOf(id));
    const payload = {
      tags: [...tags, cacheTags.host('www.xn--bcher-kva.de')],
      storeTag: `store:${id}`,
    };
    expect(invalidateCacheJob.payload.safeParse(payload).success).toBe(true);
    for (const tag of ['other:x', 'store:', 'store:a b', 'store:A']) {
      expect(invalidateCacheJob.payload.safeParse({ ...payload, tags: [tag] }).success).toBe(false);
    }
  });
});

describe('NoCdn', () => {
  it('purges nothing, as there is no CDN yet', async () => {
    const cdn: CdnProvider = new NoCdn();
    await expect(cdn.purge(['store:store_1'])).resolves.toBeUndefined();
  });
});
