import { SITEMAP_PAGE_SIZE } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  resourcePath,
  robotsTxt,
  sitemapFileAt,
  sitemapIndex,
  sitemapPages,
  sitemapPath,
  urlSet,
} from './sitemaps.ts';

const ORIGIN = 'https://lamps.example';

describe('robots.txt (P3.8.3)', () => {
  it('keeps crawlers out of search and the shopper’s own pages, and names the sitemap', () => {
    expect(robotsTxt(ORIGIN)).toBe(
      [
        'User-agent: *',
        'Disallow: /search',
        'Disallow: /cart',
        'Disallow: /checkout',
        'Disallow: /account',
        'Disallow: /orders',
        '',
        'Sitemap: https://lamps.example/sitemap.xml',
        '',
      ].join('\n'),
    );
  });
});

describe('the sitemap index', () => {
  it('lists the pages’ map, and a map for every page of products and collections', () => {
    const index = sitemapIndex(ORIGIN, {
      products: SITEMAP_PAGE_SIZE + 1,
      collections: 3,
      pages: 0,
      blogs: 1,
      articles: 2,
    });
    expect(index).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '<sitemap><loc>https://lamps.example/sitemap/pages.xml</loc></sitemap>',
        '<sitemap><loc>https://lamps.example/sitemap/products-1.xml</loc></sitemap>',
        '<sitemap><loc>https://lamps.example/sitemap/products-2.xml</loc></sitemap>',
        '<sitemap><loc>https://lamps.example/sitemap/collections-1.xml</loc></sitemap>',
        '<sitemap><loc>https://lamps.example/sitemap/blogs-1.xml</loc></sitemap>',
        '<sitemap><loc>https://lamps.example/sitemap/articles-1.xml</loc></sitemap>',
        '</sitemapindex>',
        '',
      ].join('\n'),
    );
  });

  it('lists no map of what the store does not have', () => {
    const index = sitemapIndex(ORIGIN, {
      products: 0,
      collections: 0,
      pages: 0,
      blogs: 0,
      articles: 0,
    });
    expect(index).toContain('pages.xml');
    expect(index).not.toMatch(/products|collections/u);
  });
});

describe('the maps', () => {
  it('name an article by its blog and itself', () => {
    expect(resourcePath('articles', 'news/opening-day')).toBe('/blogs/news/opening-day');
    expect(resourcePath('pages', 'über-uns')).toBe('/pages/%C3%BCber-uns');
  });

  it('list each address, with when it last changed', () => {
    expect(
      urlSet(ORIGIN, [
        ...sitemapPages(['refund', 'terms']),
        { path: resourcePath('products', 'brass-lamp'), updatedAt: '2026-12-02T10:00:00.000Z' },
      ]),
    ).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '<url><loc>https://lamps.example/</loc></url>',
        '<url><loc>https://lamps.example/collections</loc></url>',
        '<url><loc>https://lamps.example/policies/refund</loc></url>',
        '<url><loc>https://lamps.example/policies/terms</loc></url>',
        '<url><loc>https://lamps.example/products/brass-lamp</loc><lastmod>2026-12-02T10:00:00.000Z</lastmod></url>',
        '</urlset>',
        '',
      ].join('\n'),
    );
  });

  it('encode handles, and escape what XML would read', () => {
    const map = urlSet('https://a&b.example', [
      { path: resourcePath('collections', 'été & <hiver>'), updatedAt: null },
    ]);
    expect(map).toContain(
      '<loc>https://a&amp;b.example/collections/%C3%A9t%C3%A9%20%26%20%3Chiver%3E</loc>',
    );
  });

  it('are found at the addresses the index gives them, and nowhere else', () => {
    for (const file of [
      { kind: 'pages' },
      { kind: 'resource', resource: 'products', page: 1 },
      { kind: 'resource', resource: 'collections', page: 12 },
    ] as const) {
      expect(sitemapFileAt(sitemapPath(file))).toEqual(file);
    }
    for (const pathname of [
      '/sitemap.xml',
      '/sitemap/products-0.xml',
      '/sitemap/products-01.xml',
      '/sitemap/products-123456.xml',
      '/sitemap/menus-1.xml',
      '/sitemap/products-1.xml/more',
      '/collections/sitemap/products-1.xml',
    ]) {
      expect(sitemapFileAt(pathname), pathname).toBeNull();
    }
  });
});
