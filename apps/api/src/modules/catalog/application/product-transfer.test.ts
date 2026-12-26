import { type AppError, omit, type Result } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { catalogTestbed, TEST_STORE } from '../test-support/testbed.ts';
import type { ProductImport } from './product-transfer.ts';

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

const SHIRT: ProductImport = {
  handle: 'linen-shirt',
  title: 'Linen Shirt',
  descriptionHtml: '<p>Soft.</p>',
  status: 'active',
  vendor: 'Acme',
  productType: 'Shirts',
  tags: ['summer', 'linen'],
  options: [
    { name: 'Size', values: ['S', 'M'] },
    { name: 'Color', values: ['Red'] },
  ],
  variants: [
    { sku: 'LS-S-R', optionValues: ['S', 'Red'], priceAmount: 2500 },
    { sku: 'LS-M-R', optionValues: ['M', 'Red'], priceAmount: 2700, weightGrams: 300 },
  ],
  mediaIds: [],
};

describe('importing a product (P2.7.3)', () => {
  it('creates a product under its handle with the listed variants', async () => {
    const bed = catalogTestbed();
    const outcome = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));

    expect(outcome.kind).toBe('created');
    const product = valueOf(await bed.useCases.getProduct.execute(outcome.productId));
    expect(product).toMatchObject({
      handle: 'linen-shirt',
      title: 'Linen Shirt',
      status: 'active',
      vendor: 'Acme',
      tags: ['summer', 'linen'],
      variants: [
        { sku: 'LS-S-R', title: 'S / Red', priceAmount: 2500 },
        { sku: 'LS-M-R', title: 'M / Red', priceAmount: 2700, weightGrams: 300 },
      ],
    });
    expect(bed.events.map(({ kind }) => kind)).toEqual(['created']);
  });

  it('changes nothing when the same product is imported again', async () => {
    const bed = catalogTestbed();
    const created = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));
    const before = valueOf(await bed.useCases.getProduct.execute(created.productId));

    const again = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));

    expect(again).toEqual({ ...created, kind: 'unchanged' });
    expect(valueOf(await bed.useCases.getProduct.execute(created.productId))).toEqual(before);
    expect(bed.products.rows.size).toBe(1);
    expect(bed.events.map(({ kind }) => kind)).toEqual(['created']);
  });

  it('finds the product by its handle in any case, and keeps variants matched by SKU', async () => {
    const bed = catalogTestbed();
    const created = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));
    const before = valueOf(await bed.useCases.getProduct.execute(created.productId));

    const outcome = valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        ...SHIRT,
        handle: 'LINEN-SHIRT',
        title: 'Linen Shirt II',
        // Reordered, and the second renamed: the SKU still names it.
        variants: [
          { sku: 'LS-M-R', optionValues: ['M', 'Red'], priceAmount: 2900 },
          { sku: 'LS-S-R', optionValues: ['S', 'Red'], priceAmount: 2500 },
        ],
      }),
    );

    const after = valueOf(await bed.useCases.getProduct.execute(created.productId));
    expect(outcome).toEqual({
      kind: 'updated',
      productId: created.productId,
      variantIds: after.variants.map(({ id }) => id),
    });
    expect(after.handle).toBe('linen-shirt');
    expect(after.title).toBe('Linen Shirt II');
    expect(after.variants.map(({ id, priceAmount }) => [id, priceAmount])).toEqual([
      [before.variants[1]?.id, 2900],
      [before.variants[0]?.id, 2500],
    ]);
    expect(bed.events.map(({ kind }) => kind)).toEqual(['created', 'updated']);
  });

  it('matches a variant without a SKU by its option values, any case', async () => {
    const bed = catalogTestbed();
    const plain: ProductImport = {
      ...SHIRT,
      variants: [
        { sku: null, optionValues: ['S', 'Red'], priceAmount: 2500 },
        { sku: null, optionValues: ['M', 'Red'], priceAmount: 2700 },
      ],
    };
    const created = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, plain));
    const before = valueOf(await bed.useCases.getProduct.execute(created.productId));

    valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        ...plain,
        variants: [
          { sku: 'NEW-S', optionValues: ['s', 'red'], priceAmount: 2500 },
          { sku: null, optionValues: ['M', 'Red'], priceAmount: 2700 },
        ],
      }),
    );

    const after = valueOf(await bed.useCases.getProduct.execute(created.productId));
    expect(after.variants.map(({ id }) => id)).toEqual(before.variants.map(({ id }) => id));
    expect(after.variants[0]?.sku).toBe('NEW-S');
  });

  it('replaces the variants: one not in the file is removed, a new one added', async () => {
    const bed = catalogTestbed();
    const created = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));

    valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [
          { name: 'Size', values: ['S', 'L'] },
          { name: 'Color', values: ['Red'] },
        ],
        variants: [
          { sku: 'LS-S-R', optionValues: ['S', 'Red'], priceAmount: 2500 },
          { sku: 'LS-L-R', optionValues: ['L', 'Red'], priceAmount: 3100 },
        ],
      }),
    );

    const after = valueOf(await bed.useCases.getProduct.execute(created.productId));
    expect(after.variants.map(({ sku }) => sku)).toEqual(['LS-S-R', 'LS-L-R']);
  });

  it('keeps fields the file does not have', async () => {
    const bed = catalogTestbed();
    const created = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));

    const withoutSome = omit(SHIRT, ['vendor', 'tags']);
    const outcome = valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        ...withoutSome,
        variants: [
          { sku: 'LS-S-R', optionValues: ['S', 'Red'] },
          { sku: 'LS-M-R', optionValues: ['M', 'Red'], priceAmount: 2700 },
        ],
      }),
    );

    expect(outcome.kind).toBe('unchanged');
    const after = valueOf(await bed.useCases.getProduct.execute(created.productId));
    expect(after).toMatchObject({ vendor: 'Acme', tags: ['summer', 'linen'] });
    expect(after.variants[1]?.weightGrams).toBe(300);
  });

  it('gives a product without options its default variant', async () => {
    const bed = catalogTestbed();
    const outcome = valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        handle: 'mug',
        title: 'Mug',
        options: [],
        variants: [{ sku: 'MUG', optionValues: [], priceAmount: 900 }],
      }),
    );
    const product = valueOf(await bed.useCases.getProduct.execute(outcome.productId));
    expect(product.variants).toMatchObject([{ title: 'Default', sku: 'MUG', priceAmount: 900 }]);

    const again = valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        handle: 'mug',
        title: 'Mug',
        options: [],
        variants: [{ sku: 'MUG-2', optionValues: [], priceAmount: 900 }],
      }),
    );
    expect(again.kind).toBe('updated');
    const after = valueOf(await bed.useCases.getProduct.execute(outcome.productId));
    // The only variant of a product without options is the same variant, whatever its SKU.
    expect(after.variants.map(({ id }) => id)).toEqual(product.variants.map(({ id }) => id));
  });

  it('answers the problems of an invalid product, and writes nothing', async () => {
    const bed = catalogTestbed();
    const result = await bed.useCases.importProduct.execute(TEST_STORE, {
      ...SHIRT,
      variants: [{ sku: 'X', optionValues: ['XL', 'Red'], priceAmount: 1 }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('validation_error');
    expect(result.error.issues.length).toBeGreaterThan(0);
    expect(bed.products.rows.size).toBe(0);
  });

  it('uses images of the library, and refuses others', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const created = valueOf(
      await bed.useCases.importProduct.execute(TEST_STORE, {
        ...SHIRT,
        mediaIds: [image],
        variants: [
          { sku: 'LS-S-R', optionValues: ['S', 'Red'], priceAmount: 2500, mediaId: image },
          { sku: 'LS-M-R', optionValues: ['M', 'Red'], priceAmount: 2700 },
        ],
      }),
    );
    const product = valueOf(await bed.useCases.getProduct.execute(created.productId));
    expect(product.mediaIds).toEqual([image]);
    expect(product.variants[0]?.mediaId).toBe(image);

    const refused = await bed.useCases.importProduct.execute(TEST_STORE, {
      ...SHIRT,
      handle: 'other',
      mediaIds: [bed.products.rows.keys().next().value ?? image],
    });
    expect(refused.ok).toBe(false);
  });

  it('needs a title for a new product, but not to update one', async () => {
    const bed = catalogTestbed();
    const untitled = omit(SHIRT, ['title']);
    const refused = await bed.useCases.importProduct.execute(TEST_STORE, untitled);
    expect(!refused.ok && refused.error.issues).toEqual([
      expect.objectContaining({ path: 'title', code: 'required' }),
    ]);

    valueOf(await bed.useCases.importProduct.execute(TEST_STORE, SHIRT));
    const kept = valueOf(await bed.useCases.importProduct.execute(TEST_STORE, untitled));
    expect(kept.kind).toBe('unchanged');
  });

  it('holds new products to the plan’s limit', async () => {
    const bed = catalogTestbed();
    bed.limit = 0;
    const result = await bed.useCases.importProduct.execute(TEST_STORE, SHIRT);
    expect(!result.ok && result.error.code).toBe('plan_limit_exceeded');
  });
});

describe('exporting products (P2.7.4)', () => {
  it('pages through every product, oldest first, with variants and images', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    for (const handle of ['a', 'b', 'c']) {
      valueOf(
        await bed.useCases.importProduct.execute(TEST_STORE, {
          ...SHIRT,
          handle,
          title: handle.toUpperCase(),
          mediaIds: [image],
          variants: (SHIRT.variants ?? []).map((variant) => ({
            ...variant,
            sku: `${handle}-${variant.sku ?? ''}`,
          })),
        }),
      );
      bed.clock.advance(1_000);
    }

    const filters = {
      status: null,
      vendor: null,
      productType: null,
      tag: null,
      collectionId: null,
      stock: null,
      search: null,
    };
    const first = await bed.useCases.exportProducts.page(filters, null, 2);
    expect(first.map(({ handle }) => handle)).toEqual(['a', 'b']);
    expect(first[0]).toMatchObject({
      title: 'A',
      options: SHIRT.options,
      variants: [{ sku: 'a-LS-S-R' }, { sku: 'a-LS-M-R' }],
      images: [{ id: image, url: `https://img.test/${image}/640` }],
    });
    const last = first.at(-1);
    if (last === undefined) throw new Error('expected a page');
    const second = await bed.useCases.exportProducts.page(
      filters,
      { value: last.createdAt, id: last.id },
      2,
    );
    expect(second.map(({ handle }) => handle)).toEqual(['c']);

    const drafts = await bed.useCases.exportProducts.page(
      { ...filters, status: 'draft' },
      null,
      10,
    );
    expect(drafts).toEqual([]);
  });
});
