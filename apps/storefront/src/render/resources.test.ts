import { sampleStorefront } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { lookUpResource } from './resources.ts';

describe('the resource a route names', () => {
  it('is a policy the store has written, by its type', async () => {
    const storefront = sampleStorefront();
    await expect(lookUpResource(storefront, { type: 'policy', handle: 'terms' })).resolves.toEqual({
      type: 'policy',
      id: 'terms',
      handle: 'terms',
    });
    await expect(
      lookUpResource(
        { ...storefront, policies: { get: () => Promise.resolve(null) } },
        { type: 'policy', handle: 'terms' },
      ),
    ).resolves.toBeNull();
  });

  it('is none for a policy there is not, without asking for it', async () => {
    const storefront = {
      ...sampleStorefront(),
      policies: { get: () => Promise.reject(new Error('asked')) },
    };
    await expect(
      lookUpResource(storefront, { type: 'policy', handle: 'cookies' }),
    ).resolves.toBeNull();
  });
});
