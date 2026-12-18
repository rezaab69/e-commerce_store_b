import { describe, expect, it, vi } from 'vitest';

import type { CdnProvider } from '../application/ports.ts';
import { NoCdn } from './no-cdn.ts';
import { ValkeyTagInvalidator } from './valkey-tag-invalidator.ts';

describe('ValkeyTagInvalidator', () => {
  it('marks every tag in one script, remembered for two hours', async () => {
    const evalScript = vi.fn(() => Promise.resolve('1765000000000000'));
    await new ValkeyTagInvalidator({ eval: evalScript }).invalidate([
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
  });

  it('asks nothing for no tags', async () => {
    const evalScript = vi.fn();
    await new ValkeyTagInvalidator({ eval: evalScript }).invalidate([]);
    expect(evalScript).not.toHaveBeenCalled();
  });
});

describe('NoCdn', () => {
  it('purges nothing, as there is no CDN yet', async () => {
    const cdn: CdnProvider = new NoCdn();
    await expect(cdn.purge(['store:store_1'])).resolves.toBeUndefined();
  });
});
