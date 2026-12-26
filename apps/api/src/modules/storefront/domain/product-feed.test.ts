import { describe, expect, it } from 'vitest';

import { feedItem, type FeedItem, feedStart, feedText, isGtin } from './product-feed.ts';

const SHOP = { name: 'Lamps & more', origin: 'https://lamps.example', currency: 'EUR' } as const;
const ITEM: FeedItem = {
  id: 'var_1',
  groupId: 'prod_1',
  title: 'Paper lantern <large>',
  variantTitle: 'Red',
  hasVariants: true,
  descriptionHtml: '<p>Folds &amp; glows.</p><p>Handmade\u0007 &#x2014; in Berlin</p>',
  handle: 'paper-lantern',
  images: ['https://img.example/1', 'https://img.example/2'],
  available: true,
  priceAmount: 1_250,
  formerAmount: 2_000,
  vendor: 'Akari',
  productType: 'Lamps',
  sku: 'PL-1',
  barcode: '4006381333931',
  weightGrams: 300,
};

const field = (item: string | null, name: string): readonly string[] =>
  [...(item ?? '').matchAll(new RegExp(`<g:${name}>(.*?)</g:${name}>`, 'g'))].map(
    ([, value]) => value ?? '',
  );

describe('a product feed (MKT-002, P6.5.4)', () => {
  it('describes a variant as the channels ask for it, with everything escaped', () => {
    const item = feedItem(ITEM, SHOP, 'google');
    expect(field(item, 'id')).toEqual(['var_1']);
    expect(field(item, 'item_group_id')).toEqual(['prod_1']);
    expect(field(item, 'title')).toEqual(['Paper lantern &lt;large&gt; – Red']);
    expect(field(item, 'description')).toEqual(['Folds &amp; glows. Handmade — in Berlin']);
    expect(field(item, 'link')).toEqual([
      'https://lamps.example/products/paper-lantern?variant=var_1',
    ]);
    expect(field(item, 'image_link')).toEqual(['https://img.example/1']);
    expect(field(item, 'additional_image_link')).toEqual(['https://img.example/2']);
    expect(field(item, 'price')).toEqual(['20.00 EUR']);
    expect(field(item, 'sale_price')).toEqual(['12.50 EUR']);
    expect(field(item, 'gtin')).toEqual(['4006381333931']);
    expect(field(item, 'identifier_exists')).toEqual([]);
    expect(field(item, 'availability')).toEqual(['in_stock']);
    expect(feedStart(SHOP)).toContain('<title>Lamps &amp; more</title>');
  });

  it('says it the way of each channel, and what it does not know', () => {
    const plain = {
      ...ITEM,
      hasVariants: false,
      available: false,
      formerAmount: null,
      vendor: null,
      barcode: '123',
      descriptionHtml: '',
      weightGrams: null,
    };
    const item = feedItem(plain, SHOP, 'meta');
    expect(field(item, 'availability')).toEqual(['out of stock']);
    expect(field(item, 'title')).toEqual(['Paper lantern &lt;large&gt;']);
    expect(field(item, 'description')).toEqual(['Paper lantern &lt;large&gt;']);
    expect(field(item, 'price')).toEqual(['12.50 EUR']);
    expect(field(item, 'identifier_exists')).toEqual(['no']);
    for (const absent of ['sale_price', 'gtin', 'brand', 'item_group_id', 'shipping_weight']) {
      expect(field(item, absent)).toEqual([]);
    }
  });

  it('leaves out what has no image, and cuts what is too long', () => {
    expect(feedItem({ ...ITEM, images: [] }, SHOP, 'google')).toBeNull();
    const [title = ''] = field(
      feedItem({ ...ITEM, title: 'é'.repeat(200) }, SHOP, 'google'),
      'title',
    );
    expect(Array.from(title)).toHaveLength(150);
    expect(title.endsWith('…')).toBe(true);
  });

  it('knows a GTIN by its check digit', () => {
    expect(['4006381333931', '96385074', '036000291452'].map(isGtin)).toEqual([true, true, true]);
    expect(['4006381333932', '12345', 'ABCDEFGH'].map(isGtin)).toEqual([false, false, false]);
  });

  it('reads the words of a description', () => {
    expect(feedText('<ul><li>One</li><li>Two&nbsp;&#50;&unknown;</li></ul>')).toBe(
      'One Two 2&unknown;',
    );
  });
});
