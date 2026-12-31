import { createApiClient } from '@sb/api-client';
import { THEME_DATA_ROUTES } from '@sb/contracts';
import { money } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { describe, expect, it, vi } from 'vitest';

import { translatorFor } from '../i18n.ts';
import {
  suggestRequestOf,
  suggestResponse,
  suggestionsOf,
  type SuggestionText,
} from './suggest.ts';

const text: SuggestionText = {
  formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
  t: translatorFor('en'),
  previewToken: null,
};

const image = {
  id: 'med_01jcz7m3k8e4rt5v6w7x8y9zab',
  url: 'https://img.example/full.webp',
  width: 1_000,
  height: 800,
  alt: 'A paper lantern',
  focalPoint: null,
  sizes: [
    { width: 640, url: 'https://img.example/640.webp' },
    { width: 160, url: 'https://img.example/160.webp' },
    { width: 64, url: 'https://img.example/64.webp' },
  ],
  placeholder: null,
};

const product = (handle: string, priceVaries: boolean, featuredImage: typeof image | null) => ({
  id: 'prod_01jcz7m3k8e4rt5v6w7x8y9zab',
  handle,
  title: `The ${handle}`,
  vendor: null,
  featuredImage,
  price: money(2_400, 'USD'),
  compareAtPrice: null,
  priceVaries,
  rating: null,
  available: true,
  secondImage: null,
  options: [],
  variants: [],
});

const answered = {
  products: [product('paper lantern', true, image), product('lamp', false, null)],
  collections: [{ id: 'col_01jcz7m3k8e4rt5v6w7x8y9zab', handle: 'lighting', title: 'Lighting' }],
};

describe('a suggestion request', () => {
  it.each([
    ['q=%20desk%20%20lamp%20&limit=6', { words: 'desk lamp', limit: 6 }],
    ['q=lamp', { words: 'lamp', limit: 4 }],
    ['q=lamp&limit=99', { words: 'lamp', limit: 10 }],
    ['q=lamp&limit=0', { words: 'lamp', limit: 1 }],
    ['q=lamp&limit=many', { words: 'lamp', limit: 4 }],
    ['', { words: '', limit: 4 }],
  ])('reads %s', (query, expected) => {
    expect(suggestRequestOf(new URLSearchParams(query))).toEqual(expected);
  });

  it('keeps no more words than a search takes', () => {
    expect(suggestRequestOf(new URLSearchParams({ q: 'a '.repeat(300) })).words).toHaveLength(199);
  });
});

describe('suggestions as the store answers them', () => {
  it('are links of the store, with formatted prices and a thumbnail', () => {
    expect(suggestionsOf('lan', answered, text)).toEqual({
      query: 'lan',
      products: [
        {
          title: 'The paper lantern',
          href: '/products/paper%20lantern',
          price: 'From $24.00',
          image: {
            url: 'https://img.example/160.webp',
            alt: 'A paper lantern',
            width: 160,
            height: 128,
          },
        },
        { title: 'The lamp', href: '/products/lamp', price: '$24.00', image: null },
      ],
      collections: [{ title: 'Lighting', href: '/collections/lighting' }],
      announcement: '2 products and 1 collection',
    });
  });

  it('keep a shopper on the draft, and use the picture itself when it has no size to spare', () => {
    const small = { ...image, sizes: [{ width: 64, url: 'https://img.example/64.webp' }] };
    const suggestions = suggestionsOf(
      'lamp',
      { products: [product('lamp', false, small)], collections: [] },
      { ...text, previewToken: 'tok en' },
    );

    expect(suggestions.products[0]).toMatchObject({
      href: '/products/lamp?preview=tok+en',
      image: { url: 'https://img.example/full.webp', width: 1_000, height: 800 },
    });
    expect(suggestions.announcement).toBe('1 product and no collections');
  });
});

describe('the answer to /search/suggest', () => {
  function apiAnswering(answer: () => Response) {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(answer()));
    return {
      fetch,
      api: createApiClient(THEME_DATA_ROUTES, { baseUrl: 'http://api.test', fetch }),
    };
  }
  const problem = (status: number) =>
    Response.json(
      { type: 'about:blank', title: 'No', status, code: 'x', detail: 'x', errors: [], meta: {} },
      { status },
    );

  it('asks the API and may be kept a moment, by this shopper only', async () => {
    const { api, fetch } = apiAnswering(() => Response.json(answered));

    const response = await suggestResponse(api, { words: 'lan', limit: 3 }, text);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, max-age=30');
    expect(await response.json()).toMatchObject({
      query: 'lan',
      collections: [{ title: 'Lighting' }],
    });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      'http://api.test/storefront/v1/search/suggest?q=lan&limit=3',
    );
  });

  it('asks nothing without words, and keeps nothing of a draft', async () => {
    const { api, fetch } = apiAnswering(() => Response.json(answered));

    const response = await suggestResponse(
      api,
      { words: '', limit: 4 },
      {
        ...text,
        previewToken: 'tok',
      },
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ products: [], collections: [] });
  });

  it('says search is unavailable while the API cannot answer, and fails on its own mistakes', async () => {
    const down = await suggestResponse(
      apiAnswering(() => problem(503)).api,
      { words: 'a', limit: 4 },
      text,
    );

    expect(down.status).toBe(503);
    expect(down.headers.get('cache-control')).toBe('no-store');
    await expect(
      suggestResponse(apiAnswering(() => problem(422)).api, { words: 'a', limit: 4 }, text),
    ).rejects.toThrow();
  });
});
