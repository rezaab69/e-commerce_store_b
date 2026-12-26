import { SAMPLE } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import type { PageSubject } from './metadata.ts';
import { matchRoute } from './routes.ts';
import {
  COLLECTION,
  ORIGIN,
  PRODUCT,
  productWith,
  SIZED_PRODUCT,
  STORE,
  t,
} from './seo-fixtures.ts';
import { scriptJson, structuredData } from './structured-data.ts';

const place = { origin: ORIGIN, store: STORE, t };

function dataOf(segments: string[], subject: PageSubject = { kind: 'route' }) {
  return structuredData(matchRoute(segments), subject, place);
}

const HOME_CRUMB = {
  '@type': 'ListItem',
  position: 1,
  name: 'Home',
  item: 'https://lamps.example/',
};

describe('the structured data of a store’s pages (P3.8.2)', () => {
  it('describes the store and its search on the home page', () => {
    expect(dataOf([])).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        '@id': 'https://lamps.example/#organization',
        name: 'Lamp Works',
        url: 'https://lamps.example/',
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        '@id': 'https://lamps.example/#website',
        name: 'Lamp Works',
        url: 'https://lamps.example/',
        publisher: { '@id': 'https://lamps.example/#organization' },
        inLanguage: 'en-GB',
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: 'https://lamps.example/search?q={search_term_string}',
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ]);
  });

  it('describes an article, its author and where it sits (CNT-003)', () => {
    const [article] = SAMPLE.articles;
    const [page] = SAMPLE.pages;
    if (article === undefined || page === undefined) throw new Error('Samples');
    const url = `https://lamps.example/blogs/journal/${article.handle}`;
    const [data, trail] = dataOf(['blogs', 'journal', article.handle], {
      kind: 'article',
      article,
    });
    expect(data).toMatchObject({
      '@type': 'BlogPosting',
      headline: article.title,
      url,
      datePublished: article.publishedAt,
      author: { '@type': 'Person', name: 'Ada Lovelace' },
      publisher: { '@type': 'Organization', name: 'Lamp Works' },
      keywords: 'Workshop',
    });
    expect(trail).toMatchObject({
      itemListElement: [{ name: 'Home' }, { name: 'Journal' }, { name: article.title, item: url }],
    });
    const [anonymous] = dataOf(['blogs', 'journal', article.handle], {
      kind: 'article',
      article: { ...article, authorName: null, image: null, excerpt: null, tags: [] },
    });
    expect(anonymous).toMatchObject({ author: { '@type': 'Organization' } });
    expect(anonymous).not.toHaveProperty('keywords');
    expect(dataOf(['blogs', 'journal'], { kind: 'blog', blog: SAMPLE.blog })).toHaveLength(1);
    expect(dataOf(['pages', 'about'], { kind: 'page', page })).toMatchObject([
      { itemListElement: [{ name: 'Home' }, { name: 'About us' }] },
    ]);
  });

  it('describes a product with one offer, and where it sits', () => {
    const [product, trail] = dataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: PRODUCT,
    });
    expect(product).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      '@id': 'https://lamps.example/products/brass-lamp#product',
      name: 'Brass desk lamp',
      url: 'https://lamps.example/products/brass-lamp',
      description: 'A warm brass lamp & a linen shade.',
      image: ['https://cdn.example/med_01/1920.webp', 'https://cdn.example/med_02/640.webp'],
      brand: { '@type': 'Brand', name: 'Lamp Works' },
      category: 'Lighting',
      sku: 'LAMP-1',
      offers: [
        {
          '@type': 'Offer',
          url: 'https://lamps.example/products/brass-lamp',
          sku: 'LAMP-1',
          price: '49.00',
          priceCurrency: 'EUR',
          availability: 'https://schema.org/InStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@id': 'https://lamps.example/#organization' },
        },
      ],
    });
    expect(trail).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        HOME_CRUMB,
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Brass desk lamp',
          item: 'https://lamps.example/products/brass-lamp',
        },
      ],
    });
  });

  it('says what buyers made of it, once somebody has reviewed it (CAT-011)', () => {
    const rated = productWith({ rating: { average: 4.5, count: 12 } });
    const [data] = dataOf(['products', rated.handle], { kind: 'product', product: rated });
    expect(data).toMatchObject({
      aggregateRating: { '@type': 'AggregateRating', ratingValue: 4.5, reviewCount: 12 },
    });
    const [without] = dataOf(['products', 'lamp'], { kind: 'product', product: PRODUCT });
    expect(without).not.toHaveProperty('aggregateRating');
  });

  it('offers each variant at its own address, with its price and stock', () => {
    const [product] = dataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: SIZED_PRODUCT,
    });
    expect(product).not.toHaveProperty('sku');
    expect(product).toMatchObject({
      offers: [
        {
          url: 'https://lamps.example/products/brass-lamp?variant=var_01jxq6fd1ve7t9w5a8m2b3c4e1',
          name: 'S',
          sku: 'LAMP-S',
          price: '49.00',
          availability: 'https://schema.org/InStock',
        },
        {
          url: 'https://lamps.example/products/brass-lamp?variant=var_01jxq6fd1ve7t9w5a8m2b3c4e2',
          name: 'L',
          price: '69.00',
          availability: 'https://schema.org/OutOfStock',
        },
      ],
    });
    expect((product as unknown as { offers: object[] }).offers[1]).not.toHaveProperty('sku');
  });

  it('leaves out what a product does not have', () => {
    const [product] = dataOf(['products', 'brass-lamp'], {
      kind: 'product',
      product: productWith({
        vendor: null,
        productType: null,
        descriptionHtml: '',
        images: [],
        featuredImage: null,
      }),
    });
    for (const property of ['description', 'image', 'brand', 'category']) {
      expect(product).not.toHaveProperty(property);
    }
  });

  it('places a collection and the list of collections', () => {
    const collections = {
      '@type': 'ListItem',
      position: 2,
      name: 'Collections',
      item: 'https://lamps.example/collections',
    };
    expect(
      dataOf(['collections', 'lighting'], { kind: 'collection', collection: COLLECTION }),
    ).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          HOME_CRUMB,
          collections,
          {
            '@type': 'ListItem',
            position: 3,
            name: 'Lighting',
            item: 'https://lamps.example/collections/lighting',
          },
        ],
      },
    ]);
    expect(dataOf(['collections'])).toEqual([
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [HOME_CRUMB, collections],
      },
    ]);
  });

  it('says nothing of search results, nor of a page that is not there', () => {
    expect(dataOf(['search'])).toEqual([]);
    expect(dataOf(['products', 'gone'], { kind: 'not-found' })).toEqual([]);
    expect(dataOf(['nowhere', 'at', 'all', 'here'], { kind: 'not-found' })).toEqual([]);
  });
});

describe('scriptJson', () => {
  it('cannot end its script, whatever the text', () => {
    const separators = '\u2028\u2029';
    const text = `</script><script>alert(1)</script> & <!-- ${separators}`;
    const json = scriptJson({ name: text });
    for (const character of ['<', '>', '&', '\u2028', '\u2029'])
      expect(json).not.toContain(character);
    expect(JSON.parse(json)).toEqual({ name: text });
  });
});
