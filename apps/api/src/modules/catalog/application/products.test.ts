import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { catalogTestbed, TEST_STORE } from '../test-support/testbed.ts';
import type { ProductListQuery } from './ports.ts';
import type { ProductChanges } from './product-state.ts';
import type { ProductView } from './products.ts';

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function errorOf<T>(result: Result<T, AppError>): AppError {
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

function updated(
  outcome: { kind: 'updated'; product: ProductView } | { kind: 'conflict'; current: ProductView },
): ProductView {
  if (outcome.kind !== 'updated') throw new Error('expected an update');
  return outcome.product;
}

const SHIRT = {
  title: 'Linen Shirt',
  status: 'draft' as const,
};

describe('creating a product (CAT-001)', () => {
  it('without options has one default variant, a handle from its title, and an event', async () => {
    const bed = catalogTestbed();
    const product = valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));

    expect(product).toMatchObject({
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      status: 'draft',
      publishedAt: null,
      version: 1,
      options: [],
      variants: [{ title: 'Default', optionValues: [], position: 1, priceAmount: 0 }],
    });
    expect(bed.events).toEqual([
      { kind: 'created', productId: product.id, handle: 'linen-shirt', status: 'draft' },
    ]);
  });

  it('with options has every combination as a variant', async () => {
    const bed = catalogTestbed();
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [
          { name: 'Size', values: ['S', 'M'] },
          { name: 'Color', values: ['Red', 'Blue'] },
        ],
      }),
    );
    expect(product.variants.map(({ title }) => title)).toEqual([
      'S / Red',
      'S / Blue',
      'M / Red',
      'M / Blue',
    ]);
  });

  it('takes a numbered handle when its title’s is taken, and refuses a taken handle given', async () => {
    const bed = catalogTestbed();
    valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));
    const second = valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));
    expect(second.handle).toBe('linen-shirt-2');

    const taken = errorOf(
      await bed.useCases.createProduct.execute(TEST_STORE, { ...SHIRT, handle: 'linen-shirt' }),
    );
    expect(taken.code).toBe('conflict');
    expect(taken.issues).toEqual([expect.objectContaining({ path: 'handle', code: 'taken' })]);
  });

  it('sanitizes the description, keeps tags once, and sets when it was first published', async () => {
    const bed = catalogTestbed();
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        status: 'active',
        descriptionHtml: '<p onclick="alert(1)">Soft <script>alert(1)</script>linen</p>',
        tags: ['Summer', 'summer', 'Linen'],
        vendor: '',
      }),
    );
    expect(product).toMatchObject({
      descriptionHtml: '<p>Soft linen</p>',
      tags: ['Summer', 'Linen'],
      vendor: null,
      publishedAt: bed.clock.now(),
    });
  });

  it('answers every problem at once', async () => {
    const bed = catalogTestbed();
    const error = errorOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [
          { name: 'Size', values: ['S', 's'] },
          { name: 'size', values: ['A'] },
        ],
        mediaIds: ['0193a9c4-0000-7000-8000-000000000001' as Uuid],
      }),
    );
    expect(error.code).toBe('validation_error');
    expect(error.issues.map(({ path }) => path)).toEqual(
      expect.arrayContaining(['options[0].values[1]', 'options[1].name']),
    );
  });

  it('refuses media that is not a ready image of the library', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const error = errorOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        mediaIds: [image, '0193a9c4-0000-7000-8000-000000000001' as Uuid],
      }),
    );
    expect(error.issues).toEqual([expect.objectContaining({ path: 'media[1]', code: 'invalid' })]);
  });

  it('holds to the variant limit and the plan’s product limit', async () => {
    const bed = catalogTestbed({ maxVariants: 4 });
    const tooMany = errorOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [
          { name: 'Size', values: ['S', 'M', 'L'] },
          { name: 'Color', values: ['Red', 'Blue'] },
        ],
      }),
    );
    expect(tooMany.issues).toEqual([expect.objectContaining({ path: 'options', code: 'too_big' })]);

    bed.limit = 1;
    valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));
    const over = errorOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));
    expect(over.code).toBe('plan_limit_exceeded');
  });

  it('takes variants as listed, prices and images included', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [{ name: 'Size', values: ['S', 'M'] }],
        variants: [
          { optionValues: ['m'], priceAmount: 2500, sku: 'SH-M', mediaId: image },
          { optionValues: ['S'], priceAmount: 2000 },
        ],
        mediaIds: [image],
      }),
    );
    expect(product.variants).toMatchObject([
      { title: 'M', optionValues: ['M'], priceAmount: 2500, sku: 'SH-M', mediaId: image },
      { title: 'S', optionValues: ['S'], priceAmount: 2000, sku: null, mediaId: null },
    ]);
    expect(product.images.map(({ id }) => id)).toEqual([image]);
  });

  it('refuses a variant image the product does not show', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const error = errorOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        variants: [{ mediaId: image }],
      }),
    );
    expect(error.issues).toEqual([
      expect.objectContaining({ path: 'variants[0].mediaId', code: 'invalid' }),
    ]);
  });
});

describe('changing a product (CAT-001, CAT-002)', () => {
  async function shirt(bed = catalogTestbed()) {
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [{ name: 'Size', values: ['S', 'M'] }],
        variants: [
          { optionValues: ['S'], priceAmount: 2000, sku: 'SH-S' },
          { optionValues: ['M'], priceAmount: 2200, sku: 'SH-M' },
        ],
      }),
    );
    bed.events.splice(0);
    return { bed, product };
  }

  it('changes what is given, moves the version and records an event', async () => {
    const { bed, product } = await shirt();
    const after = updated(
      valueOf(
        await bed.useCases.updateProduct.execute(product.id, 1, {
          title: 'Linen Shirt, washed',
          status: 'active',
        }),
      ),
    );
    expect(after).toMatchObject({
      title: 'Linen Shirt, washed',
      handle: 'linen-shirt',
      status: 'active',
      version: 2,
      publishedAt: bed.clock.now(),
    });
    expect(after.variants).toEqual(product.variants);
    expect(bed.events).toEqual([
      { kind: 'updated', productId: product.id, handle: 'linen-shirt', status: 'active' },
    ]);
  });

  it('answers the current product when the version is old', async () => {
    const { bed, product } = await shirt();
    const outcome = valueOf(
      await bed.useCases.updateProduct.execute(product.id, 7, { title: 'X' }),
    );
    expect(outcome).toMatchObject({ kind: 'conflict', current: { version: 1 } });
    expect(bed.events).toEqual([]);
  });

  it('keeps the variants that still fit when the options change', async () => {
    const { bed, product } = await shirt();
    const [small, medium] = product.variants;
    const after = updated(
      valueOf(
        await bed.useCases.updateProduct.execute(product.id, 1, {
          options: [
            { name: 'Size', values: ['S', 'M', 'L'] },
            { name: 'Color', values: ['Red'] },
          ],
        }),
      ),
    );
    expect(after.variants).toMatchObject([
      { id: small?.id, title: 'S / Red', sku: 'SH-S', priceAmount: 2000 },
      { id: medium?.id, title: 'M / Red', sku: 'SH-M', priceAmount: 2200 },
      // A new variant sells like the first, but names no item.
      { title: 'L / Red', sku: null, priceAmount: 2000 },
    ]);
  });

  it('replaces the variants as listed: kept with their id, new without, removed when not listed', async () => {
    const { bed, product } = await shirt();
    const small = product.variants[0];
    if (small === undefined) throw new Error('no variant');
    const after = updated(
      valueOf(
        await bed.useCases.updateProduct.execute(product.id, 1, {
          options: [{ name: 'Size', values: ['S', 'L'] }],
          variants: [
            { optionValues: ['L'], priceAmount: 2400 },
            { id: small.id, sku: null },
          ],
        }),
      ),
    );
    expect(after.variants).toMatchObject([
      { title: 'L', priceAmount: 2400, position: 1 },
      { id: small.id, title: 'S', priceAmount: 2000, sku: null, position: 2 },
    ]);
  });

  it('refuses a variant of another product and variants that clash', async () => {
    const { bed, product } = await shirt();
    const error = errorOf(
      await bed.useCases.updateProduct.execute(product.id, 1, {
        variants: [{ id: '0193a9c4-0000-7000-8000-000000000009' as Uuid }, { optionValues: ['S'] }],
      }),
    );
    expect(error.issues).toEqual([expect.objectContaining({ path: 'variants[0].id' })]);
    const clash = errorOf(
      await bed.useCases.updateProduct.execute(product.id, 1, {
        variants: [{ optionValues: ['S'] }, { optionValues: ['s'] }],
      }),
    );
    expect(clash.issues).toEqual([
      expect.objectContaining({ path: 'variants[1].optionValues', code: 'duplicate' }),
    ]);
  });

  it('refuses a handle another product has, and frees it when that product is deleted', async () => {
    const { bed, product } = await shirt();
    const other = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, { ...SHIRT, title: 'Wool Scarf' }),
    );
    const taken = errorOf(
      await bed.useCases.updateProduct.execute(product.id, 1, { handle: 'wool-scarf' }),
    );
    expect(taken.code).toBe('conflict');

    valueOf(await bed.useCases.deleteProduct.execute(other.id, 1));
    const after = updated(
      valueOf(await bed.useCases.updateProduct.execute(product.id, 1, { handle: 'wool-scarf' })),
    );
    expect(after.handle).toBe('wool-scarf');
  });

  it('tells of an address that changed, once shoppers could have seen it (CNT-004)', async () => {
    const { bed, product } = await shirt();
    await bed.useCases.updateProduct.execute(product.id, 1, { handle: 'shirt' });
    expect(bed.moves).toEqual([]);
    await bed.useCases.updateProduct.execute(product.id, 2, { status: 'active' });
    await bed.useCases.updateProduct.execute(product.id, 3, { handle: 'summer-shirt' });
    expect(bed.moves).toEqual([{ from: '/products/shirt', to: '/products/summer-shirt' }]);
  });

  it('keeps the first publication date when archived and made active again', async () => {
    const { bed, product } = await shirt();
    updated(valueOf(await bed.useCases.updateProduct.execute(product.id, 1, { status: 'active' })));
    const published = bed.clock.now();
    bed.clock.advance(60_000);
    updated(
      valueOf(await bed.useCases.updateProduct.execute(product.id, 2, { status: 'archived' })),
    );
    const again = updated(
      valueOf(await bed.useCases.updateProduct.execute(product.id, 3, { status: 'active' })),
    );
    expect(again.publishedAt).toEqual(published);
  });

  it('publishes a draft when its time comes, and no other (CAT-012)', async () => {
    const { bed, product } = await shirt();
    const publishAt = new Date(bed.clock.now().getTime() + 60_000);
    const scheduled = updated(
      valueOf(await bed.useCases.updateProduct.execute(product.id, 1, { publishAt })),
    );
    expect(scheduled).toMatchObject({ status: 'draft', publishAt, publishedAt: null });
    expect(await bed.useCases.publishDueProducts.execute()).toBe(0);

    bed.clock.advance(60_000);
    expect(await bed.useCases.publishDueProducts.execute()).toBe(1);
    expect(valueOf(await bed.useCases.getProduct.execute(product.id))).toMatchObject({
      status: 'active',
      publishAt: null,
      publishedAt: publishAt,
      version: 3,
    });
    expect(bed.events.at(-1)).toMatchObject({ kind: 'updated', status: 'active' });
    expect(await bed.useCases.publishDueProducts.execute()).toBe(0);
  });

  it('is scheduled as a draft and ahead of time only', async () => {
    const { bed, product } = await shirt();
    const codes = async (version: number, changes: ProductChanges) => {
      const outcome = await bed.useCases.updateProduct.execute(product.id, version, changes);
      return outcome.ok ? outcome.value.kind : outcome.error.issues.map(({ code }) => code);
    };
    const later = new Date(bed.clock.now().getTime() + 60_000);
    expect(await codes(1, { publishAt: bed.clock.now() })).toEqual(['not_future']);
    expect(await codes(1, { publishAt: later, status: 'active' })).toEqual(['not_allowed']);
    expect(await codes(1, { publishAt: later })).toBe('updated');
    // Saved again after its time, before the worker came by.
    bed.clock.advance(120_000);
    expect(await codes(2, { publishAt: later, title: 'Shirt' })).toBe('updated');
    // Another status forgets it.
    expect(await codes(3, { status: 'archived' })).toBe('updated');
    expect(await bed.useCases.publishDueProducts.execute()).toBe(0);
  });

  it('drops a variant’s image when the product stops showing it', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        variants: [{ mediaId: image }],
        mediaIds: [image],
      }),
    );
    const after = updated(
      valueOf(await bed.useCases.updateProduct.execute(product.id, 1, { mediaIds: [] })),
    );
    expect(after.variants[0]?.mediaId).toBeNull();
  });
});

describe('deleting a product', () => {
  it('needs the current version, then hides it and records an event', async () => {
    const bed = catalogTestbed();
    const product = valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));

    expect(valueOf(await bed.useCases.deleteProduct.execute(product.id, 3))).toMatchObject({
      kind: 'conflict',
    });
    expect(valueOf(await bed.useCases.deleteProduct.execute(product.id, 1))).toEqual({
      kind: 'deleted',
    });
    expect(errorOf(await bed.useCases.getProduct.execute(product.id)).code).toBe('not_found');
    expect(bed.events.at(-1)).toEqual({
      kind: 'deleted',
      productId: product.id,
      handle: 'linen-shirt',
      status: 'draft',
    });
  });
});

describe('duplicating a product (CAT-009)', () => {
  it('copies it as a draft with new variants, without SKUs, under a free handle', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const original = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        status: 'active',
        options: [{ name: 'Size', values: ['S', 'M'] }],
        variants: [
          { optionValues: ['S'], priceAmount: 2000, sku: 'SH-S', mediaId: image },
          { optionValues: ['M'], priceAmount: 2200, sku: 'SH-M' },
        ],
        mediaIds: [image],
      }),
    );
    const copy = valueOf(
      await bed.useCases.duplicateProduct.execute(TEST_STORE, original.id, { status: 'draft' }),
    );

    expect(copy).toMatchObject({
      title: 'Linen Shirt',
      handle: 'linen-shirt-2',
      status: 'draft',
      publishedAt: null,
      options: original.options,
      mediaIds: [image],
    });
    expect(copy.variants).toMatchObject([
      { title: 'S', priceAmount: 2000, sku: null, mediaId: image },
      { title: 'M', priceAmount: 2200, sku: null },
    ]);
    const originalIds = new Set(original.variants.map(({ id }) => id));
    for (const variant of copy.variants) expect(originalIds.has(variant.id)).toBe(false);
    expect(bed.events.at(-1)).toMatchObject({ kind: 'created', productId: copy.id });
  });

  it('takes a new title and handle, and counts against the plan', async () => {
    const bed = catalogTestbed();
    const original = valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));
    const copy = valueOf(
      await bed.useCases.duplicateProduct.execute(TEST_STORE, original.id, {
        title: 'Hemp Shirt',
        handle: 'hemp',
        status: 'active',
      }),
    );
    expect(copy).toMatchObject({
      title: 'Hemp Shirt',
      handle: 'hemp',
      publishedAt: bed.clock.now(),
    });

    bed.limit = 2;
    const over = errorOf(
      await bed.useCases.duplicateProduct.execute(TEST_STORE, original.id, { status: 'draft' }),
    );
    expect(over.code).toBe('plan_limit_exceeded');
  });
});

describe('listing products (CAT-006)', () => {
  it('filters, searches, sorts and pages', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    for (const [title, vendor, tags] of [
      ['Linen Shirt', 'Acme', ['summer']],
      ['Wool Scarf', 'acme', ['winter']],
      ['Linen Trousers', 'Other', ['summer']],
    ] as const) {
      valueOf(
        await bed.useCases.createProduct.execute(TEST_STORE, {
          title,
          status: 'draft',
          vendor,
          tags,
          mediaIds: [image],
          variants: [{ priceAmount: title.length * 100, sku: `SKU-${title}` }],
        }),
      );
      bed.clock.advance(1000);
    }
    const base: ProductListQuery = {
      limit: 10,
      sort: { field: 'title', direction: 'asc' },
      after: null,
      search: null,
      status: null,
      vendor: null,
      productType: null,
      tag: null,
      collectionId: null,
      stock: null,
    };
    const titles = async (query: Partial<ProductListQuery>) =>
      (
        await bed.useCases.listProducts.execute(
          { ...base, ...query },
          { variants: false, media: false },
        )
      ).map(({ title }) => title);

    expect(await titles({})).toEqual(['Linen Shirt', 'Linen Trousers', 'Wool Scarf']);
    expect(await titles({ search: 'linen' })).toEqual(['Linen Shirt', 'Linen Trousers']);
    expect(await titles({ search: 'sku-wool' })).toEqual(['Wool Scarf']);
    expect(await titles({ vendor: 'ACME' })).toEqual(['Linen Shirt', 'Wool Scarf']);
    expect(await titles({ tag: 'summer', sort: { field: 'title', direction: 'desc' } })).toEqual([
      'Linen Trousers',
      'Linen Shirt',
    ]);

    const [first] = await bed.useCases.listProducts.execute(base, { variants: true, media: true });
    expect(first).toMatchObject({
      variantCount: 1,
      minPriceAmount: 1100,
      featuredImage: { id: image },
      images: [{ id: image }],
      variants: [{ sku: 'SKU-Linen Shirt' }],
    });
  });
});

describe('products showing media that is deleted (MED-003)', () => {
  it('count as uses, then let go of it, each recording an event', async () => {
    const bed = catalogTestbed();
    const image = bed.addImage();
    const product = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        variants: [{ mediaId: image }],
        mediaIds: [image],
      }),
    );
    expect(await bed.useCases.mediaReferences.usesOf(image)).toBe(1);

    await bed.useCases.mediaReferences.release(image);

    const after = valueOf(await bed.useCases.getProduct.execute(product.id));
    expect(after).toMatchObject({ mediaIds: [], images: [], version: 2 });
    expect(after.variants[0]?.mediaId).toBeNull();
    expect(await bed.useCases.mediaReferences.usesOf(image)).toBe(0);
    expect(bed.events.at(-1)).toMatchObject({ kind: 'updated', productId: product.id });
  });
});

describe('telling other modules about saved variants (P2-WP3)', () => {
  it('passes the live variants of a created, changed or duplicated product to every listener', async () => {
    const bed = catalogTestbed();
    const created = valueOf(
      await bed.useCases.createProduct.execute(TEST_STORE, {
        ...SHIRT,
        options: [{ name: 'Size', values: ['S', 'M'] }],
      }),
    );
    const changed = updated(
      valueOf(
        await bed.useCases.updateProduct.execute(created.id, created.version, {
          options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
        }),
      ),
    );
    const copy = valueOf(
      await bed.useCases.duplicateProduct.execute(TEST_STORE, created.id, { status: 'draft' }),
    );

    expect(bed.savedVariants).toEqual([
      created.variants.map(({ id }) => id),
      changed.variants.map(({ id }) => id),
      copy.variants.map(({ id }) => id),
    ]);
    expect(changed.variants).toHaveLength(3);
  });

  it('tells nobody about a refused change', async () => {
    const bed = catalogTestbed();
    const created = valueOf(await bed.useCases.createProduct.execute(TEST_STORE, SHIRT));

    await bed.useCases.updateProduct.execute(created.id, created.version + 1, { title: 'Late' });

    expect(bed.savedVariants).toHaveLength(1);
  });
});
