import { describe, expect, it } from 'vitest';

import type { Product } from '../api.ts';
import {
  type Conventions,
  emptyProductValues,
  formPathOf,
  gramsOf,
  matchVariants,
  type ProductValues,
  requestOf,
  splitValues,
  stockChangesOf,
  valuesOfProduct,
  type VariantValues,
  weightTextOf,
} from './product-form.ts';

const USD: Conventions = {
  locale: 'en',
  currency: 'USD',
  weightUnit: 'kg',
  timeZone: 'Asia/Tehran',
};

function variant(overrides: Partial<VariantValues> = {}): VariantValues {
  return { ...emptyProductValues().variants[0]!, ...overrides };
}

describe('option values as merchants type them', () => {
  it('are split on commas, trimmed, and kept once, case aside', () => {
    expect(splitValues(' Small, Medium ,,small, Large ')).toEqual(['Small', 'Medium', 'Large']);
    expect(splitValues('')).toEqual([]);
  });
});

describe('the variant matrix (CAT-002)', () => {
  it('has one variant per combination, in the options’ order', () => {
    const variants = matchVariants(
      [
        { name: 'Size', values: 'S, M' },
        { name: 'Color', values: 'Red, Blue' },
      ],
      [variant({ price: '10' })],
    );
    expect(variants.map(({ optionValues }) => optionValues)).toEqual([
      ['S', 'Red'],
      ['S', 'Blue'],
      ['M', 'Red'],
      ['M', 'Blue'],
    ]);
    // New variants start from the first variant’s settings, without its identity.
    expect(
      variants.every(({ price, sku, id }) => price === '10' && sku === '' && id === null),
    ).toBe(true);
  });

  it('keeps the variants that still fit, case aside, with what was entered for them', () => {
    const current = [
      variant({ id: 'variant_1', optionValues: ['S'], price: '10', sku: 'S-1', onHand: '4' }),
      variant({ id: 'variant_2', optionValues: ['M'], price: '12', sku: 'M-1' }),
    ];
    const variants = matchVariants([{ name: 'Size', values: 'm, L' }], current);
    expect(variants.map(({ id, optionValues, sku }) => [id, optionValues, sku])).toEqual([
      ['variant_2', ['m'], 'M-1'],
      [null, ['L'], ''],
    ]);
    expect(variants[1]?.price).toBe('10');
  });

  it('has the one default variant without options, and ignores options without a name or values', () => {
    const current = [variant({ id: 'variant_1', optionValues: ['S'], sku: 'S-1' })];
    expect(matchVariants([], current)).toEqual([{ ...current[0], optionValues: [] }]);
    expect(
      matchVariants(
        [
          { name: '', values: 'S' },
          { name: 'Size', values: '' },
        ],
        current,
      ),
    ).toEqual([{ ...current[0], optionValues: [] }]);
  });
});

describe('weights in the store’s unit', () => {
  it('convert to whole grams and back', () => {
    expect(gramsOf('1.25', 'kg', 'en')).toBe(1250);
    expect(gramsOf('1,5', 'kg', 'de')).toBe(1500);
    expect(gramsOf('2', 'lb', 'en')).toBe(907);
    expect(gramsOf('3', 'oz', 'en')).toBe(85);
    expect(gramsOf('250', 'g', 'en')).toBe(250);
    expect(gramsOf('', 'kg', 'en')).toBeNull();
    expect(gramsOf('heavy', 'kg', 'en')).toBeUndefined();
    expect(weightTextOf(1250, 'kg', 'en')).toBe('1.25');
    expect(weightTextOf(907, 'lb', 'en')).toBe('2');
    expect(weightTextOf(null, 'kg', 'en')).toBe('');
  });
});

const PRODUCT: Product = {
  id: 'product_1',
  title: 'Lamp',
  handle: 'lamp',
  descriptionHtml: '<p>Warm</p>',
  status: 'draft',
  vendor: 'Acme',
  productType: null,
  tags: ['brass', 'desk'],
  seo: { title: null, description: 'A warm lamp' },
  templateSuffix: null,
  publishedAt: null,
  publishAt: null,
  options: [{ name: 'Size', position: 1, values: ['S', 'M'] }],
  variants: [
    {
      id: 'variant_1',
      title: 'S',
      optionValues: ['S'],
      position: 1,
      sku: 'L-S',
      barcode: null,
      price: { amount: 1999 },
      compareAtPrice: null,
      cost: { amount: 500 },
      taxable: true,
      requiresShipping: true,
      weightGrams: 1250,
      inventoryTracked: true,
      inventoryPolicy: 'deny',
      lowStockThreshold: null,
      mediaId: null,
    },
    {
      id: 'variant_2',
      title: 'M',
      optionValues: ['M'],
      position: 2,
      sku: null,
      barcode: null,
      price: { amount: 2499 },
      compareAtPrice: { amount: 2999 },
      cost: null,
      taxable: false,
      requiresShipping: false,
      weightGrams: null,
      inventoryTracked: false,
      inventoryPolicy: 'continue',
      lowStockThreshold: null,
      mediaId: null,
    },
  ],
  media: [{ id: 'media_1', position: 1, alt: null, width: 10, height: 10, image: null }],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 3,
};

describe('a product in the form and back', () => {
  it('shows a product’s values in the store’s conventions, with its stock', () => {
    const values = valuesOfProduct(PRODUCT, new Map([['variant_1', 7]]), USD);
    expect(values).toMatchObject({
      title: 'Lamp',
      tags: 'brass, desk',
      vendor: 'Acme',
      productType: '',
      seoTitle: '',
      seoDescription: 'A warm lamp',
      media: ['media_1'],
      options: [{ name: 'Size', values: 'S, M' }],
    });
    expect(values.variants[0]).toMatchObject({
      id: 'variant_1',
      price: '19.99',
      cost: '5.00',
      compareAtPrice: '',
      weight: '1.25',
      onHand: '7',
      onHandBefore: 7,
    });
    expect(values.variants[1]).toMatchObject({
      onHand: '',
      onHandBefore: null,
      continueSelling: true,
    });
  });

  it('becomes the request, with amounts in minor units and weights in grams', () => {
    const values = valuesOfProduct(PRODUCT, new Map([['variant_1', 7]]), USD);
    const result = requestOf(
      {
        ...values,
        handle: '',
        tags: 'brass, , desk, Brass',
        variants: values.variants.map((each, index) =>
          index === 1 ? { ...each, weight: '0.5' } : each,
        ),
      },
      USD,
    );
    expect(result).toEqual({
      ok: true,
      body: {
        title: 'Lamp',
        publishAt: null,
        descriptionHtml: '<p>Warm</p>',
        status: 'draft',
        vendor: 'Acme',
        productType: null,
        tags: ['brass', 'desk'],
        seo: { title: null, description: 'A warm lamp' },
        templateSuffix: null,
        options: [{ name: 'Size', values: ['S', 'M'] }],
        media: ['media_1'],
        variants: [
          {
            id: 'variant_1',
            optionValues: ['S'],
            price: { amount: 1999 },
            compareAtPrice: null,
            cost: { amount: 500 },
            sku: 'L-S',
            barcode: null,
            taxable: true,
            requiresShipping: true,
            // Unchanged in the field: the grams as stored, never rounded through the unit.
            weightGrams: 1250,
            inventoryTracked: true,
            inventoryPolicy: 'deny',
            lowStockThreshold: null,
          },
          {
            id: 'variant_2',
            optionValues: ['M'],
            price: { amount: 2499 },
            compareAtPrice: { amount: 2999 },
            cost: null,
            sku: null,
            barcode: null,
            taxable: false,
            requiresShipping: false,
            weightGrams: 500,
            inventoryTracked: false,
            inventoryPolicy: 'continue',
            lowStockThreshold: null,
          },
        ],
      },
    });
  });

  it('reports every value it cannot read, by field', () => {
    const values: ProductValues = {
      ...emptyProductValues(),
      title: 'Lamp',
      handle: 'Lamp Shade',
      options: [
        { name: 'Size', values: 'S' },
        { name: 'size', values: 'M' },
        { name: 'Color', values: '' },
      ],
      variants: [
        variant({ price: '', compareAtPrice: '1.234', cost: 'x', weight: 'heavy', onHand: '1.5' }),
      ],
    };
    const result = requestOf(values, USD);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([
      { path: 'options.1.name', code: 'duplicate' },
      { path: 'options.2.values', code: 'required' },
      { path: 'variants.0.price', code: 'required' },
      { path: 'variants.0.compareAtPrice', code: 'invalid_amount' },
      { path: 'variants.0.cost', code: 'invalid_amount' },
      { path: 'variants.0.weight', code: 'invalid_weight' },
      { path: 'variants.0.onHand', code: 'invalid_quantity' },
    ]);
  });

  it('keeps a handle that was typed, lowercased by the API, and a new product without one', () => {
    const values = { ...emptyProductValues(), title: 'Lamp' };
    const created = requestOf({ ...values, variants: [variant({ price: '5' })] }, USD);
    expect(created.ok && 'handle' in created.body).toBe(false);
    const named = requestOf(
      { ...values, handle: 'desk-lamp', variants: [variant({ price: '5' })] },
      USD,
    );
    expect(named.ok && named.body.handle).toBe('desk-lamp');
  });
});

describe('stock entered in the editor', () => {
  it('becomes counts of the tracked variants whose quantity changed, by their saved identifiers', () => {
    const values = valuesOfProduct(PRODUCT, new Map([['variant_1', 7]]), USD);
    const edited: ProductValues = {
      ...values,
      options: [{ name: 'Size', values: 'S, M, L' }],
      variants: [
        { ...values.variants[0]!, onHand: '9' },
        values.variants[1]!,
        variant({ optionValues: ['L'], onHand: '3' }),
      ],
    };
    const saved: Product = {
      ...PRODUCT,
      variants: [
        ...PRODUCT.variants,
        { ...PRODUCT.variants[0]!, id: 'variant_3', optionValues: ['L'], title: 'L' },
      ],
    };
    expect(stockChangesOf(edited, saved)).toEqual([
      { variantId: 'variant_1', onHand: 9 },
      { variantId: 'variant_3', onHand: 3 },
    ]);
    expect(stockChangesOf(values, PRODUCT)).toEqual([]);
  });
});

describe('issues the API reported, on the form’s fields', () => {
  it('map to the field that holds them, or to none', () => {
    expect(formPathOf('handle')).toBe('handle');
    expect(formPathOf('tags[3]')).toBe('tags');
    expect(formPathOf('seo.description')).toBe('seoDescription');
    expect(formPathOf('options[1].values[2]')).toBe('options.1.values');
    expect(formPathOf('variants[2].price.amount')).toBe('variants.2.price');
    expect(formPathOf('variants[0].weightGrams')).toBe('variants.0.weight');
    expect(formPathOf('variants[0].optionValues')).toBeNull();
    expect(formPathOf('variants')).toBeNull();
    expect(formPathOf('media[0]')).toBeNull();
  });

  it('include a missing title', () => {
    const result = requestOf({ ...emptyProductValues(), variants: [variant({ price: '1' })] }, USD);
    expect(result).toEqual({ ok: false, issues: [{ path: 'title', code: 'required' }] });
  });
});

describe('when a draft is published (CAT-012)', () => {
  const at = '2026-12-24T18:00:30.000Z';
  const draft = valuesOfProduct({ ...PRODUCT, publishAt: at }, null, USD);

  it('is in the store’s time zone, and as it was while nobody changes it', () => {
    expect(draft.publishAt).toBe('2026-12-24T21:30');
    expect(requestOf(draft, USD)).toMatchObject({ ok: true, body: { publishAt: at } });
    expect(requestOf({ ...draft, publishAt: '2026-12-25T00:00' }, USD)).toMatchObject({
      body: { publishAt: '2026-12-24T20:30:00.000Z' },
    });
  });

  it('is nothing once it is active, and a date that exists', () => {
    expect(requestOf({ ...draft, status: 'active' }, USD)).toMatchObject({
      body: { publishAt: null },
    });
    expect(requestOf({ ...draft, publishAt: '2026-02-30T10:00' }, USD)).toMatchObject({
      issues: [{ path: 'publishAt', code: 'invalid_date' }],
    });
  });

  it('comes with a threshold for the email about stock', () => {
    const variants = draft.variants.map((one) => ({ ...one, lowStockThreshold: '3' }));
    expect(requestOf({ ...draft, variants }, USD)).toMatchObject({
      body: { variants: [{ lowStockThreshold: 3 }, { lowStockThreshold: 3 }] },
    });
    const wrong = draft.variants.map((one) => ({ ...one, lowStockThreshold: 'few' }));
    expect(requestOf({ ...draft, variants: wrong }, USD)).toMatchObject({ ok: false });
  });
});
