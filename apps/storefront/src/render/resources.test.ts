import { SAMPLE, sampleStorefront } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { lookUpResource } from './resources.ts';

describe('the resource a route names', () => {
  it('is a policy the store has written, by its type', async () => {
    const storefront = sampleStorefront();
    await expect(lookUpResource(storefront, { type: 'policy', handle: 'terms' })).resolves.toEqual({
      resource: { type: 'policy', id: 'terms', handle: 'terms' },
      templateSuffix: null,
      metafields: [],
    });
    await expect(
      lookUpResource(
        { ...storefront, policies: { get: () => Promise.resolve(null) } },
        { type: 'policy', handle: 'terms' },
      ),
    ).resolves.toBeNull();
  });

  it('is a page, a blog, or an article of the blog its address names (P5-WP6)', async () => {
    const storefront = sampleStorefront();
    const [article] = SAMPLE.articles;
    if (article === undefined) throw new Error('A sample article');
    await expect(
      lookUpResource(storefront, { type: 'page', handle: 'about' }),
    ).resolves.toMatchObject({ resource: { type: 'page', handle: 'about' } });
    await expect(
      lookUpResource(storefront, { type: 'blog', handle: 'journal' }),
    ).resolves.toMatchObject({ resource: { type: 'blog', id: SAMPLE.blog.id } });
    const named = { type: 'article', handle: article.handle, parent: 'journal' } as const;
    await expect(lookUpResource(storefront, named)).resolves.toEqual({
      resource: {
        type: 'article',
        id: article.id,
        handle: article.handle,
        blog: { id: SAMPLE.blog.id, handle: 'journal' },
      },
      templateSuffix: null,
      metafields: [],
    });
    await expect(lookUpResource(storefront, { ...named, handle: 'gone' })).resolves.toBeNull();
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
