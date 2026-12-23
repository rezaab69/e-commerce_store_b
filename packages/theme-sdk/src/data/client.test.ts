import type { CacheTag } from '@sb/contracts';
import { money } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { type Reference, type StorefrontClient, tagStorefrontClient } from './client.ts';
import type { ProductListing } from './listing.ts';
import type { RichTextHtml, StorefrontProductSummary } from './types.ts';

const summary = (id: string): StorefrontProductSummary => ({
  id,
  handle: id,
  title: id,
  vendor: null,
  featuredImage: null,
  price: money(1_000, 'EUR'),
  compareAtPrice: null,
  priceVaries: false,
  available: true,
});
const html = '' as RichTextHtml;

const collectionProducts = vi.fn(() => Promise.resolve([summary('p4')]));

function fakeClient(): StorefrontClient {
  return {
    products: {
      get: vi.fn((reference: Reference) =>
        Promise.resolve(
          'handle' in reference && reference.handle === 'missing'
            ? null
            : {
                ...summary('p1'),
                descriptionHtml: html,
                productType: null,
                tags: [],
                images: [],
                options: [],
                variants: [],
                seo: { title: null, description: null },
                publishedAt: null,
                updatedAt: '2026-12-14T12:00:00.000Z',
              },
        ),
      ),
      list: vi.fn((ids: readonly string[]) =>
        Promise.resolve(ids.filter((id) => id !== 'gone').map(summary)),
      ),
      recommendations: vi.fn(() => Promise.resolve([summary('p2'), summary('p3')])),
    },
    collections: {
      get: vi.fn(() => Promise.resolve(null)),
      list: vi.fn(() =>
        Promise.resolve([
          {
            id: 'c1',
            handle: 'c1',
            title: 'C',
            descriptionHtml: html,
            image: null,
            seo: { title: null, description: null },
            updatedAt: '2026-12-14T12:00:00.000Z',
          },
        ]),
      ),
      all: vi.fn(() =>
        Promise.resolve([
          {
            id: 'c3',
            handle: 'c3',
            title: 'C',
            descriptionHtml: html,
            image: null,
            seo: { title: null, description: null },
            updatedAt: '2026-12-14T12:00:00.000Z',
          },
        ]),
      ),
      products: collectionProducts,
      listing: vi.fn((collectionId: string) =>
        Promise.resolve(
          collectionId === 'gone'
            ? null
            : {
                products: [summary('p5')],
                facets: null,
                nextCursor: null,
                filtersUnavailable: false,
              },
        ),
      ),
    },
    search: {
      products: vi.fn((q: string) =>
        Promise.resolve(
          q === 'down'
            ? { status: 'unavailable' as const }
            : {
                status: 'found' as const,
                products: [summary('p6'), summary('p7')],
                facets: null,
                nextCursor: null,
                total: 2,
              },
        ),
      ),
    },
    menus: {
      get: vi.fn(() =>
        Promise.resolve({ id: 'm1', handle: 'main-menu', title: 'Main', items: [] }),
      ),
    },
    pages: {
      get: vi.fn(() => Promise.resolve({ id: 'g1', handle: 'about', title: 'About', body: html })),
    },
    policies: {
      get: vi.fn(() =>
        Promise.resolve({
          type: 'refund' as const,
          bodyHtml: html,
          updatedAt: '2026-12-24T10:00:00.000Z',
        }),
      ),
    },
  };
}

describe('tagStorefrontClient', () => {
  function tagged() {
    const tags: CacheTag[] = [];
    return { tags, storefront: tagStorefrontClient(fakeClient(), (more) => tags.push(...more)) };
  }

  it('passes calls through and returns what the client returned', async () => {
    const { storefront } = tagged();
    expect((await storefront.products.list(['a', 'gone'])).map(({ id }) => id)).toEqual(['a']);
    await storefront.collections.products('c9', { limit: 3 });
    expect(collectionProducts).toHaveBeenCalledWith('c9', { limit: 3 });
  });

  it('tags a found resource by its identifier, whatever it was looked up by', async () => {
    const { tags, storefront } = tagged();
    await storefront.products.get({ handle: 'lantern' });
    await storefront.menus.get({ handle: 'main-menu' });
    await storefront.pages.get({ handle: 'about' });
    expect(tags).toEqual(['product:p1', 'menu:m1', 'page:g1']);
  });

  it('tags a missing resource by the identifier asked for, and not at all by handle', async () => {
    const { tags, storefront } = tagged();
    expect(await storefront.collections.get({ id: 'c7' })).toBeNull();
    expect(await storefront.products.get({ handle: 'missing' })).toBeNull();
    expect(tags).toEqual(['collection:c7']);
  });

  it('tags lists with every identifier asked for, and related products with their source', async () => {
    const { tags, storefront } = tagged();
    await storefront.products.list(['a', 'gone']);
    await storefront.collections.list(['c1', 'c2']);
    await storefront.products.recommendations('p1');
    await storefront.collections.products('c9');
    await storefront.collections.all({ limit: 5 });
    expect(tags).toEqual([
      'product:a',
      'product:gone',
      'collection:c1',
      'collection:c2',
      'product:p1',
      'product:p2',
      'product:p3',
      'collection:c9',
      'product:p4',
      'collection:c3',
    ]);
  });

  it('tags a listing with its collection and products, and search results with their products', async () => {
    const { tags, storefront } = tagged();
    const listing: ProductListing = {
      sort: null,
      available: null,
      vendors: [],
      productTypes: [],
      tags: [],
      options: [],
      price: { min: null, max: null },
      cursor: null,
    };
    await storefront.collections.listing('c9', listing);
    await storefront.collections.listing('gone', listing);
    expect(await storefront.search.products('lamp', listing)).toMatchObject({ total: 2 });
    expect(await storefront.search.products('down', listing)).toEqual({ status: 'unavailable' });
    expect(tags).toEqual([
      'collection:c9',
      'product:p5',
      'collection:gone',
      'product:p6',
      'product:p7',
    ]);
  });
});
