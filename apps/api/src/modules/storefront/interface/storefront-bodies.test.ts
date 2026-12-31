import {
  StorefrontCollection,
  StorefrontFacets,
  StorefrontProduct,
  StorefrontProductSummary,
  SUMMARY_VARIANTS_MAX,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ProductCard, ProductPage } from '../application/storefront-reads.ts';
import {
  collectionBody,
  facetsBody,
  productBody,
  productTags,
  summaryBody,
} from './storefront-bodies.ts';

const uuid = (n: number) => `0193c0a0-0000-7000-8000-00000000010${String(n)}` as Uuid;
const at = new Date('2026-12-14T12:00:00.000Z');

type Image = NonNullable<ProductCard['image']>;

const image = (changes: Partial<Image> = {}): Image => ({
  id: uuid(1),
  storageKey: 'key',
  filename: 'lamp.jpg',
  mimeType: 'image/jpeg',
  byteSize: 1,
  width: 900,
  height: 600,
  alt: null,
  focalPoint: { x: 0.5, y: 0.25 },
  status: 'ready',
  failureReason: null,
  kind: 'image',
  checksum: null,
  placeholderColor: '#b08d57',
  deletedAt: null,
  version: 1,
  createdAt: at,
  updatedAt: at,
  image: {
    thumbnailUrl: 'https://img.example/t',
    sizes: [
      { width: 320, url: 'https://img.example/320' },
      { width: 900, url: 'https://img.example/900' },
    ],
  },
  ...changes,
});

const variant = (n: number, priceAmount: number, compareAtAmount: number | null = null) => ({
  id: uuid(n),
  title: `V${String(n)}`,
  sku: null,
  optionValues: [`V${String(n)}`],
  priceAmount,
  compareAtAmount,
  mediaId: n === 2 ? uuid(1) : null,
});

const page: ProductPage = {
  product: {
    id: uuid(5),
    handle: 'lamp',
    title: 'Lamp',
    vendor: 'Lumen',
    createdAt: at,
    mediaId: uuid(1),
    secondMediaId: uuid(4),
    variants: [variant(2, 700, 900), variant(3, 500, 400)],
    descriptionHtml: '<p>Bright</p>',
    productType: null,
    tags: ['sale'],
    seoTitle: 'Lamp',
    seoDescription: null,
    templateSuffix: null,
    publishedAt: null,
    updatedAt: at,
    options: [{ name: 'Size', values: ['V2', 'V3'] }],
    mediaIds: [uuid(1), uuid(4)],
  },
  images: [image(), image({ id: uuid(4), status: 'pending', image: null })],
  forSale: new Map([
    [uuid(2), true],
    [uuid(3), false],
  ]),
  rating: { count: 3, sum: 13 },
  metafields: new Map([
    [
      uuid(5),
      [
        { key: 'care', name: 'Care', type: 'text' as const, value: 'Dust it', image: null },
        { key: 'label', name: 'Label', type: 'image' as const, value: 'med_1', image: image() },
      ],
    ],
    [uuid(2), [{ key: 'watts', name: 'Watts', type: 'number' as const, value: 9, image: null }]],
  ]),
};

describe('the bodies of the Storefront API', () => {
  it('show a product as its contract says', () => {
    const body = productBody(page, 'EUR');

    expect(StorefrontProduct.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      price: { amount: 500, currency: 'EUR' },
      compareAtPrice: null,
      priceVaries: true,
      available: true,
      publishedAt: null,
      rating: { average: 4.3, count: 3 },
      metafields: [
        { key: 'care', value: 'Dust it', image: null },
        { key: 'label', image: { url: 'https://img.example/900' } },
      ],
      featuredImage: { url: 'https://img.example/900', alt: '', focalPoint: { x: 0.5, y: 0.25 } },
    });
    // A file that is still being processed is not an image yet.
    expect(body.images).toHaveLength(1);
    expect(body.variants).toMatchObject([
      {
        available: true,
        compareAtPrice: { amount: 900, currency: 'EUR' },
        imageId: encodeTypeId(ID_PREFIXES.media, uuid(1)),
        metafields: [{ key: 'watts', value: 9 }],
      },
      { available: false, compareAtPrice: null, imageId: null },
    ]);
  });

  it('show a product nobody can buy, and one without an image', () => {
    const summary = summaryBody(
      { product: page.product, image: null, secondImage: null, forSale: new Map(), rating: null },
      'JPY',
    );

    expect(StorefrontProductSummary.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      available: false,
      featuredImage: null,
      price: { amount: 500, currency: 'JPY' },
    });
    const unmeasured = summaryBody(
      {
        product: page.product,
        image: image({ width: null, height: null }),
        secondImage: null,
        forSale: new Map(),
        rating: null,
      },
      'JPY',
    );
    expect(unmeasured.featuredImage).toBeNull();
  });

  it('show in a list what a shopper can choose of a product, and its next image', () => {
    const card = { ...page, image: image(), secondImage: image({ alt: 'From behind' }) };
    const summary = summaryBody(card, 'EUR');

    expect(StorefrontProductSummary.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      secondImage: { alt: 'From behind' },
      options: [{ name: 'Size', values: ['V2', 'V3'] }],
      variants: [
        { id: encodeTypeId(ID_PREFIXES.variant, uuid(2)), options: ['V2'], available: true },
        { id: encodeTypeId(ID_PREFIXES.variant, uuid(3)), options: ['V3'], available: false },
      ],
    });
  });

  it('name no variants in a list when there are too many for it', () => {
    const many = Array.from({ length: SUMMARY_VARIANTS_MAX + 1 }, () => variant(2, 700));
    const card = {
      ...page,
      product: { ...page.product, variants: many },
      image: null,
      secondImage: null,
    };
    expect(summaryBody(card, 'EUR')).toMatchObject({ variants: [], available: true });
    expect(productBody({ ...page, product: card.product }, 'EUR').variants).toHaveLength(
      SUMMARY_VARIANTS_MAX + 1,
    );
  });

  it('show a collection', () => {
    const body = collectionBody({
      collection: {
        id: uuid(6),
        handle: 'lamps',
        title: 'Lamps',
        descriptionHtml: '',
        mediaId: uuid(1),
        seoTitle: null,
        seoDescription: 'All lamps',
        templateSuffix: null,
        sortOrder: 'manual',
        createdAt: at,
        updatedAt: at,
      },
      image: image({ alt: 'Lamps' }),
      metafields: new Map(),
    });

    expect(StorefrontCollection.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      image: { alt: 'Lamps' },
      seo: { title: null, description: 'All lamps' },
    });
  });

  it('show facets with their prices in the store’s currency, or none', () => {
    const counts = {
      vendors: [{ value: 'Lumen', count: 2 }],
      productTypes: [{ value: 'Lamp', count: 2 }],
      tags: [{ value: 'sale', count: 1 }],
      availability: { available: 1, unavailable: 1 },
      options: [{ name: 'Size', values: [{ value: 'L', count: 2 }] }],
    };
    const body = facetsBody({ ...counts, price: { min: 500, max: 700 } }, 'EUR');

    expect(StorefrontFacets.parse(body)).toEqual(body);
    expect(body?.price).toEqual({
      min: { amount: 500, currency: 'EUR' },
      max: { amount: 700, currency: 'EUR' },
    });
    expect(body?.options).toEqual(counts.options);
    expect(facetsBody({ ...counts, price: null }, 'EUR')?.price).toBeNull();
    expect(facetsBody(null, 'EUR')).toBeNull();
  });

  it('are tagged with every product they show', () => {
    expect(productTags([{ id: 'prod_a' }, { id: 'prod_b' }])).toEqual([
      'product:prod_a',
      'product:prod_b',
    ]);
  });
});
