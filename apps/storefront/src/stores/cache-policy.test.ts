import { describe, expect, it } from 'vitest';

import { PAGE_CACHE_CONTROL, pageCacheClassOf, pageCacheHeaders } from './cache-policy.ts';

const at = (address: string) => {
  const url = new URL(address, 'http://lamps.stores.test');
  return pageCacheClassOf(url.pathname, url.searchParams);
};

describe('the cache class of a live page (storefront §8)', () => {
  it('keeps the home, product, collection, page and 404 pages public', () => {
    for (const address of [
      '/',
      '/products/desk-lamp',
      '/products/desk-lamp?variant=var_1',
      '/collections',
      '/collections/lamps',
      '/pages/about',
      '/policies/refunds',
      '/blogs/news/first',
      '/no/such/page',
      '/products/%E0%A4%A',
    ]) {
      expect(at(address), address).toBe('public');
    }
  });

  it('keeps search, suggestions and sorted, filtered or paged collections briefly', () => {
    for (const address of [
      '/search',
      '/search?q=lamp',
      '/search/suggest?q=la',
      '/collections/lamps?sort=price-asc',
      '/collections/lamps?filter.v.option.color=red',
      '/collections/lamps?page=2',
    ]) {
      expect(at(address), address).toBe('public-short');
    }
  });

  it('never keeps the cart', () => {
    expect(at('/cart')).toBe('private');
  });

  it('never keeps the answer to a browser’s Core Web Vitals (P3.10.5)', () => {
    expect(at('/web-vitals')).toBe('private');
  });
});

describe('pageCacheHeaders', () => {
  it('tags public pages with their store, which the worker purges', () => {
    expect(pageCacheHeaders('public', 'store_1')).toEqual({
      'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=60',
      'cache-tag': 'store:store_1',
    });
    expect(pageCacheHeaders('public-short', 'store_1')).toEqual({
      'cache-control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=30',
      'cache-tag': 'store:store_1',
    });
  });

  it('keeps private pages out of every cache, untagged', () => {
    expect(pageCacheHeaders('private', 'store_1')).toEqual({
      'cache-control': 'private, no-store',
    });
  });

  it('lets browsers keep nothing they would have to be told about', () => {
    expect(PAGE_CACHE_CONTROL.public).toContain('max-age=0');
    expect(PAGE_CACHE_CONTROL['public-short']).toContain('max-age=0');
  });
});
