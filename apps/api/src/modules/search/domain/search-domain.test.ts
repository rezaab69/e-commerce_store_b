import { optionFilterValue } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { PRODUCT_INDEX_SETTINGS, settingsDiffer } from './index-settings.ts';
import { buildProductDocument, type ProductSource } from './product-document.ts';
import { productFilter, quoted } from './search-filter.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;
const VARIANT_A = '0193a9c4-1a2b-7c3d-8e4f-00000000000a' as Uuid;
const VARIANT_B = '0193a9c4-1a2b-7c3d-8e4f-00000000000b' as Uuid;
const COLLECTION = '0193a9c4-1a2b-7c3d-8e4f-00000000000c' as Uuid;
const IMAGE = '0193a9c4-1a2b-7c3d-8e4f-00000000000d' as Uuid;

function source(changes: Partial<ProductSource> = {}): ProductSource {
  return {
    id: PRODUCT,
    storeId: STORE,
    title: 'Linen Shirt',
    handle: 'linen-shirt',
    status: 'active',
    vendor: 'Acme',
    productType: 'Shirts',
    tags: ['summer'],
    options: [
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Colour', values: ['Blue'] },
    ],
    variants: [
      { id: VARIANT_A, priceAmount: 2_500, forSale: false },
      { id: VARIANT_B, priceAmount: 1_900, forSale: true },
    ],
    collectionIds: [COLLECTION],
    image: {
      id: IMAGE,
      url: 'https://cdn.example/t.webp',
      alt: 'A shirt',
      width: 800,
      height: 600,
    },
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-02T10:00:00.000Z'),
    publishedAt: new Date('2026-12-01T11:00:00.000Z'),
    ...changes,
  };
}

describe('the product search document (P2.5.2)', () => {
  it('carries titles, options, prices, availability, collections and the image', () => {
    expect(buildProductDocument(source())).toEqual({
      id: PRODUCT,
      store_id: STORE,
      product_id: encodeTypeId(ID_PREFIXES.product, PRODUCT),
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      status: 'active',
      vendor: 'Acme',
      product_type: 'Shirts',
      tags: ['summer'],
      options: [
        { name: 'Size', values: ['S', 'M'] },
        { name: 'Colour', values: ['Blue'] },
      ],
      option_values: ['S', 'M', 'Blue'],
      option_pairs: ['Size:S', 'Size:M', 'Colour:Blue'],
      price_min: 1_900,
      price_max: 2_500,
      available: true,
      collection_ids: [encodeTypeId(ID_PREFIXES.collection, COLLECTION)],
      image: {
        media_id: encodeTypeId(ID_PREFIXES.media, IMAGE),
        url: 'https://cdn.example/t.webp',
        alt: 'A shirt',
        width: 800,
        height: 600,
      },
      created_at: Date.parse('2026-12-01T10:00:00.000Z'),
      updated_at: Date.parse('2026-12-02T10:00:00.000Z'),
      published_at: Date.parse('2026-12-01T11:00:00.000Z'),
    });
  });

  it('is unavailable when no variant sells, and has no image or price without them', () => {
    const document = buildProductDocument(
      source({
        variants: [{ id: VARIANT_A, priceAmount: 0, forSale: false }],
        image: null,
        publishedAt: null,
        vendor: null,
        productType: null,
      }),
    );
    expect(document).toMatchObject({
      available: false,
      price_min: 0,
      price_max: 0,
      image: null,
      published_at: null,
      vendor: null,
      product_type: null,
    });
    expect(buildProductDocument(source({ variants: [] }))).toMatchObject({
      available: false,
      price_min: null,
      price_max: null,
    });
  });

  it('lists each option value once, and prices bound every variant (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat({ max: 1_000_000 }), { minLength: 1, maxLength: 20 }),
        fc.array(fc.string({ minLength: 1, maxLength: 3 }), { maxLength: 6 }),
        (prices, values) => {
          const document = buildProductDocument(
            source({
              variants: prices.map((priceAmount, index) => ({
                id: `0193a9c4-1a2b-7c3d-8e4f-${String(index).padStart(12, '0')}` as Uuid,
                priceAmount,
                forSale: index === 0,
              })),
              options: [
                { name: 'A', values },
                { name: 'B', values },
              ],
            }),
          );
          for (const price of prices) {
            expect(document.price_min).toBeLessThanOrEqual(price);
            expect(document.price_max).toBeGreaterThanOrEqual(price);
          }
          expect(document.option_values).toEqual([...new Set(values)]);
          // Each value of each option once, with its option.
          expect(document.option_pairs).toEqual(
            ['A', 'B'].flatMap((name) =>
              [...new Set(values)].map((value) => optionFilterValue(name, value)),
            ),
          );
          expect(document.available).toBe(true);
        },
      ),
    );
  });
});

describe('the store filter of every query (ADR-010)', () => {
  it('always names the store, first', () => {
    expect(productFilter(STORE, {})).toBe(`store_id = "${STORE}"`);
    expect(
      productFilter(STORE, {
        status: 'active',
        available: true,
        collectionId: COLLECTION,
        vendor: 'Acme',
        productType: 'Shirts',
        tags: ['summer', 'linen'],
        priceMin: 100,
        priceMax: 5_000,
      }),
    ).toBe(
      [
        `store_id = "${STORE}"`,
        'status = "active"',
        'available = true',
        `collection_ids = "${encodeTypeId(ID_PREFIXES.collection, COLLECTION)}"`,
        'vendor = "Acme"',
        'product_type = "Shirts"',
        'tags IN ["summer", "linen"]',
        'price_min >= 100',
        'price_min <= 5000',
      ].join(' AND '),
    );
  });

  it('takes the values of options: any of one option, and every option named', () => {
    expect(
      productFilter(STORE, {
        options: [
          { name: 'Color', values: ['Red', 'Blue'] },
          { name: 'Fit: slim', values: ['A"b'] },
          { name: 'Size', values: [] },
        ],
      }),
    ).toBe(
      [
        `store_id = "${STORE}"`,
        'option_pairs IN ["Color:Red", "Color:Blue"]',
        'option_pairs IN ["Fit\\\\: slim:A\\"b"]',
      ].join(' AND '),
    );
  });

  it('takes several vendors or types, of which any matches', () => {
    expect(productFilter(STORE, { vendor: ['Acme', 'B"c'], productType: [] })).toBe(
      `store_id = "${STORE}" AND vendor IN ["Acme", "B\\"c"]`,
    );
  });

  it('quotes values so that none escapes its quotes (property)', () => {
    expect(quoted('a" OR store_id = "b')).toBe('"a\\" OR store_id = \\"b"');
    expect(quoted('back\\slash')).toBe('"back\\\\slash"');
    fc.assert(
      fc.property(fc.string(), (text) => {
        const literal = quoted(text);
        // Unescaping the literal gives the text back: nothing of it reads as filter syntax.
        const inner = literal.slice(1, -1);
        expect(inner.replaceAll(/\\(.)/gsu, '$1')).toBe(text);
        expect(/(^|[^\\])(\\\\)*"/u.test(inner)).toBe(false);
      }),
    );
  });
});

describe('the index settings, as code (P2.5.1)', () => {
  it('make the store, and what storefronts filter on, filterable', () => {
    expect(PRODUCT_INDEX_SETTINGS.filterableAttributes).toContain('store_id');
    expect(PRODUCT_INDEX_SETTINGS.filterableAttributes).toContain('option_pairs');
    expect(PRODUCT_INDEX_SETTINGS.searchableAttributes[0]).toBe('title');
  });

  it('sort strictly when a shopper sorts, and by relevance otherwise', () => {
    expect(PRODUCT_INDEX_SETTINGS.rankingRules[0]).toBe('sort');
    expect(
      settingsDiffer(
        { ...PRODUCT_INDEX_SETTINGS, rankingRules: ['words', 'typo', 'sort'] },
        PRODUCT_INDEX_SETTINGS,
      ),
    ).toBe(true);
  });

  it('differ only when a setting the code owns differs, order of sets aside', () => {
    const current = {
      ...PRODUCT_INDEX_SETTINGS,
      filterableAttributes: [...PRODUCT_INDEX_SETTINGS.filterableAttributes].reverse(),
      typoTolerance: { enabled: true },
    };
    expect(settingsDiffer(current, PRODUCT_INDEX_SETTINGS)).toBe(false);
    expect(
      settingsDiffer(
        {
          ...current,
          searchableAttributes: [...PRODUCT_INDEX_SETTINGS.searchableAttributes].reverse(),
        },
        PRODUCT_INDEX_SETTINGS,
      ),
    ).toBe(true);
    expect(settingsDiffer({ ...current, sortableAttributes: [] }, PRODUCT_INDEX_SETTINGS)).toBe(
      true,
    );
    const { faceting } = PRODUCT_INDEX_SETTINGS;
    for (const changed of [
      undefined,
      { ...faceting, maxValuesPerFacet: 10 },
      { ...faceting, sortFacetValuesBy: { '*': 'alpha' } },
      { ...faceting, sortFacetValuesBy: { '*': 'count', tags: 'alpha' } },
    ]) {
      expect(settingsDiffer({ ...current, faceting: changed }, PRODUCT_INDEX_SETTINGS)).toBe(true);
    }
    expect(settingsDiffer({}, PRODUCT_INDEX_SETTINGS)).toBe(true);
  });
});
