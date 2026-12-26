import type { RichTextHtml } from '@sb/theme-sdk';
import { SAMPLE } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { brandImages, pageMetadata, type PageSubject } from './metadata.ts';
import { charactersOf } from './plain-text.ts';
import { matchRoute } from './routes.ts';
import { COLLECTION, image, ORIGIN, PRODUCT, productWith, STORE, t } from './seo-fixtures.ts';

const ROUTE: PageSubject = { kind: 'route' };

function metadataOf(
  segments: string[],
  subject: PageSubject = ROUTE,
  query: Record<string, string[]> = {},
) {
  return pageMetadata(matchRoute(segments), subject, { query, store: STORE, origin: ORIGIN, t });
}

describe('the metadata of a store’s pages (P3.8.1)', () => {
  it('titles the home page with the store’s name, and describes the store', () => {
    expect(metadataOf([])).toEqual({
      title: { absolute: 'Lamp Works' },
      description: 'Shop Lamp Works online.',
      alternates: { canonical: 'https://lamps.example/' },
      openGraph: {
        title: 'Lamp Works',
        description: 'Shop Lamp Works online.',
        url: 'https://lamps.example/',
        siteName: 'Lamp Works',
        locale: 'en_GB',
        type: 'website',
      },
      twitter: { card: 'summary', title: 'Lamp Works', description: 'Shop Lamp Works online.' },
    });
  });

  it('describes a product by its title and text, at its handle’s address, with its image', () => {
    const metadata = metadataOf(['products', 'prd_01jxq6fd1ve7t9w5a8m2b3c4d6'], {
      kind: 'product',
      product: PRODUCT,
    });
    const preview = {
      url: 'https://cdn.example/med_01/960.webp',
      width: 960,
      height: 720,
      alt: 'A brass lamp on a desk',
    };
    expect(metadata).toEqual({
      title: { absolute: 'Brass desk lamp – Lamp Works' },
      description: 'A warm brass lamp & a linen shade.',
      alternates: { canonical: 'https://lamps.example/products/brass-lamp' },
      openGraph: {
        title: 'Brass desk lamp – Lamp Works',
        description: 'A warm brass lamp & a linen shade.',
        url: 'https://lamps.example/products/brass-lamp',
        siteName: 'Lamp Works',
        locale: 'en_GB',
        images: [preview],
      },
      twitter: {
        card: 'summary_large_image',
        title: 'Brass desk lamp – Lamp Works',
        description: 'A warm brass lamp & a linen shade.',
        images: [preview],
      },
    });
  });

  it('prefers what the merchant wrote for search engines', () => {
    const metadata = metadataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: productWith({ seo: { title: 'Brass lamps', description: 'Hand-made in Lyon.' } }),
    });
    expect(metadata.title).toEqual({ absolute: 'Brass lamps – Lamp Works' });
    expect(metadata.description).toBe('Hand-made in Lyon.');
  });

  it('falls back to a sentence of the platform for a product without text', () => {
    const metadata = metadataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: productWith({ descriptionHtml: '<p> </p>' }),
    });
    expect(metadata.description).toBe('Brass desk lamp, from Lamp Works.');
  });

  it('cuts a long text at a word, within 160 characters', () => {
    const words = 'Brass and linen, turned by hand. '.repeat(10);
    const metadata = metadataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: productWith({ descriptionHtml: `<p>${words}</p>` }),
    });
    expect(metadata.description).toMatch(/^Brass and linen, turned by hand\. .*\w…$/u);
    expect(charactersOf(metadata.description ?? '').length).toBeLessThanOrEqual(160);
  });

  it('offers a small image whole to link previews', () => {
    const metadata = metadataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: { ...PRODUCT, featuredImage: image('med_03', 300, 200) },
    });
    expect(metadata.openGraph?.images).toEqual([
      {
        url: 'https://cdn.example/med_03/300.webp',
        width: 300,
        height: 200,
        alt: 'A brass lamp on a desk',
      },
    ]);
  });

  it('describes a collection at its handle’s address', () => {
    const metadata = metadataOf(['collections', 'Lighting'], {
      kind: 'collection',
      collection: COLLECTION,
    });
    expect(metadata.title).toEqual({ absolute: 'Lighting – Lamp Works' });
    expect(metadata.description).toBe('Lamps for every room.');
    expect(metadata.alternates).toEqual({
      canonical: 'https://lamps.example/collections/lighting',
    });
    expect(metadata).not.toHaveProperty('robots');
    expect(
      metadataOf(
        ['collections', 'lighting'],
        { kind: 'collection', collection: COLLECTION },
        {
          utm_source: ['mail'],
        },
      ),
    ).not.toHaveProperty('robots');
  });

  it.each([
    ['sorted', { sort: ['price'] }],
    ['filtered', { vendor: ['Acme'], option: ['Size:L'] }],
    ['priced', { minPrice: ['10'] }],
    ['past its first page', { cursor: ['abc'] }],
  ])('a collection %s is a view of it: not indexed, its links followed (P3.7.4)', (_how, query) => {
    const metadata = metadataOf(
      ['collections', 'lighting'],
      { kind: 'collection', collection: COLLECTION },
      query,
    );
    expect(metadata.alternates).toEqual({
      canonical: 'https://lamps.example/collections/lighting',
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it('describes a policy by its type and text, at its one address (CNT-005)', () => {
    const bodyHtml = '<h2>Returns</h2><p>Within 30 days.</p>' as RichTextHtml;
    expect(
      metadataOf(['policies', 'refund'], {
        kind: 'policy',
        policy: { type: 'refund', bodyHtml, updatedAt: '2026-12-24T10:00:00.000Z' },
      }),
    ).toMatchObject({
      title: { absolute: 'Refund policy – Lamp Works' },
      description: 'Returns Within 30 days.',
      alternates: { canonical: 'https://lamps.example/policies/refund' },
    });
  });

  it('describes a page, a blog and an article, with the blog’s feed (P5-WP6)', () => {
    const [article] = SAMPLE.articles;
    const [page] = SAMPLE.pages;
    if (article === undefined || page === undefined) throw new Error('Samples');
    expect(metadataOf(['pages', 'about'], { kind: 'page', page })).toMatchObject({
      title: { absolute: 'About us – Lamp Works' },
      description: 'We have made lamps in a small workshop since 1999.',
      alternates: { canonical: 'https://lamps.example/pages/about' },
    });
    const blog = { kind: 'blog', blog: SAMPLE.blog } as const;
    const feed = { 'application/rss+xml': 'https://lamps.example/blogs/journal/feed.xml' };
    expect(metadataOf(['blogs', 'journal'], blog)).toMatchObject({
      description: 'Journal: articles of Lamp Works.',
      alternates: { canonical: 'https://lamps.example/blogs/journal', types: feed },
    });
    // The articles with a tag are a view of the blog.
    expect(metadataOf(['blogs', 'journal'], blog, { tag: ['x'] }).robots).toEqual({
      index: false,
      follow: true,
    });
    const shown = metadataOf(['blogs', 'journal', article.handle], { kind: 'article', article });
    expect(shown).toMatchObject({
      title: { absolute: 'How a paper lantern is made – Lamp Works' },
      description: article.excerpt,
      openGraph: { type: 'article', publishedTime: article.publishedAt },
      alternates: { types: feed },
    });
  });

  it('describes the list of collections', () => {
    const metadata = metadataOf(['collections']);
    expect(metadata.title).toEqual({ absolute: 'Collections – Lamp Works' });
    expect(metadata.description).toBe('Every collection of Lamp Works.');
    expect(metadata.alternates).toEqual({ canonical: 'https://lamps.example/collections' });
  });

  it('has the theme’s favicon, and its social image where the page has none (THM-004)', () => {
    const ICON = 'med_01jxq6fd1ve7t9w5a8m2b3c4d7';
    const SHARED = 'med_01jxq6fd1ve7t9w5a8m2b3c4d8';
    const brand = brandImages({
      favicon: image(ICON, 512, 512),
      socialImage: image(SHARED),
    });
    const about = { query: {}, store: STORE, origin: ORIGIN, t, brand };
    const home = pageMetadata(matchRoute([]), ROUTE, about);
    expect(home.icons).toEqual({ icon: `https://cdn.example/${ICON}/320.webp` });
    expect(home.openGraph?.images).toEqual([
      expect.objectContaining({ url: `https://cdn.example/${SHARED}/960.webp` }),
    ]);
    const product = pageMetadata(
      matchRoute(['products', 'brass-lamp']),
      { kind: 'product', product: PRODUCT },
      about,
    );
    expect(product.openGraph?.images).toEqual([
      expect.objectContaining({ url: expect.stringContaining('med_01') as string }),
    ]);
    // A theme without these settings, or with what is no image, has neither.
    expect(brandImages({ favicon: 'x' })).toEqual({ favicon: null, socialImage: null });
    expect(metadataOf([])).not.toHaveProperty('icons');
  });

  it('never indexes search results, and names what was searched for', () => {
    const found = metadataOf(['search'], ROUTE, { q: [' lamp '] });
    expect(found.title).toEqual({ absolute: 'Search results for “lamp” – Lamp Works' });
    expect(found.robots).toEqual({ index: false, follow: true });
    expect(found).not.toHaveProperty('alternates');
    expect(metadataOf(['search']).title).toEqual({ absolute: 'Search – Lamp Works' });
  });

  it('titles a page that is not there, with no address to index', () => {
    for (const metadata of [
      metadataOf(['products', 'gone'], { kind: 'not-found' }),
      metadataOf(['nowhere', 'at', 'all', 'here'], { kind: 'not-found' }),
    ]) {
      expect(metadata.title).toEqual({ absolute: 'Page not found – Lamp Works' });
      expect(metadata).not.toHaveProperty('alternates');
      expect(metadata).not.toHaveProperty('description');
    }
  });
});
