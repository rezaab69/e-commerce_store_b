import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { CollectionRule } from '../domain/collection-rules.ts';
import { collectionsTestbed } from '../test-support/collections-testbed.ts';
import { TEST_STORE } from '../test-support/testbed.ts';
import type { ProductChanges } from './product-state.ts';

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function errorOf<T>(result: Result<T, AppError>): AppError {
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

const SUMMER: CollectionRule = { field: 'tag', relation: 'equals', value: 'summer' };

async function product(
  bed: ReturnType<typeof collectionsTestbed>,
  changes: ProductChanges & { readonly title: string },
): Promise<Uuid> {
  return valueOf(await bed.catalog.useCases.createProduct.execute(TEST_STORE, changes)).id;
}

describe('creating and changing collections (CAT-004)', () => {
  it('creates a manual collection with a handle from its title, sanitized text and no products', async () => {
    const bed = collectionsTestbed();

    const created = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Summer Sale',
        kind: 'manual',
        descriptionHtml: '<p>Hot</p><script>alert(1)</script>',
        seoTitle: '',
        published: true,
      }),
    );

    expect(created).toMatchObject({
      handle: 'summer-sale',
      descriptionHtml: '<p>Hot</p>',
      kind: 'manual',
      rules: [],
      sortOrder: 'manual',
      seoTitle: null,
      publishedAt: bed.catalog.clock.now(),
      productsCount: 0,
      rulesRevision: 0,
      version: 1,
    });
    expect(bed.events).toEqual([
      { kind: 'created', collectionId: created.id, handle: 'summer-sale' },
    ]);
  });

  it('numbers a generated handle that is taken, and refuses a given one with 409', async () => {
    const bed = collectionsTestbed();
    await bed.useCases.createCollection.execute({ title: 'Sale', kind: 'manual' });

    const second = valueOf(
      await bed.useCases.createCollection.execute({ title: 'Sale', kind: 'manual' }),
    );
    const taken = errorOf(
      await bed.useCases.createCollection.execute({ title: 'X', kind: 'manual', handle: 'sale' }),
    );

    expect(second.handle).toBe('sale-2');
    expect(taken).toMatchObject({ code: 'conflict', issues: [{ path: 'handle', code: 'taken' }] });
  });

  it('tells of the address a published collection had, and keeps its template', async () => {
    const bed = collectionsTestbed();
    const sale = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Sale',
        kind: 'manual',
        published: true,
        templateSuffix: 'wide',
      }),
    );
    await bed.useCases.updateCollection.execute(sale.id, 1, { handle: 'summer-sale' });
    expect(bed.moves).toEqual([{ from: '/collections/sale', to: '/collections/summer-sale' }]);
    expect(valueOf(await bed.useCases.getCollection.execute(sale.id)).templateSuffix).toBe('wide');
  });

  it('refuses rules on a manual collection, none on an automated one, and an unknown image', async () => {
    const bed = collectionsTestbed();
    const gone = bed.catalog.addImage();
    bed.catalog.images.delete(gone);

    const manual = errorOf(
      await bed.useCases.createCollection.execute({ title: 'A', kind: 'manual', rules: [SUMMER] }),
    );
    const automated = errorOf(
      await bed.useCases.createCollection.execute({
        title: 'B',
        kind: 'automated',
        sortOrder: 'manual',
        imageMediaId: gone,
      }),
    );

    expect(manual.issues.map(({ path }) => path)).toEqual(['rules']);
    expect(automated.issues.map(({ path }) => path)).toEqual(['rules', 'sortOrder', 'imageId']);
  });

  it('moves the rules revision only when the rules change, and answers a stale version with the current one', async () => {
    const bed = collectionsTestbed();
    const created = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Summer',
        kind: 'automated',
        rules: [SUMMER],
      }),
    );
    expect(created).toMatchObject({
      rulesRevision: 1,
      membershipRevision: 0,
      sortOrder: 'created_desc',
    });

    const renamed = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 1, {
        title: 'Summer!',
        rules: [SUMMER],
      }),
    );
    const retargeted = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 2, { rulesMatch: 'any' }),
    );
    const stale = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 1, { title: 'Old' }),
    );

    expect(renamed).toMatchObject({
      kind: 'changed',
      collection: { rulesRevision: 1, version: 2 },
    });
    expect(retargeted).toMatchObject({
      kind: 'changed',
      collection: { rulesRevision: 2, version: 3 },
    });
    expect(stale).toMatchObject({ kind: 'conflict', current: { title: 'Summer!', version: 3 } });
  });

  it('publishes and unpublishes, keeping the first date while published', async () => {
    const bed = collectionsTestbed();
    const created = valueOf(
      await bed.useCases.createCollection.execute({ title: 'A', kind: 'manual' }),
    );
    bed.catalog.clock.advance(1_000);
    const published = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 1, { published: true }),
    );
    bed.catalog.clock.advance(1_000);
    const again = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 2, { published: true }),
    );
    const hidden = valueOf(
      await bed.useCases.updateCollection.execute(created.id, 3, { published: false }),
    );

    expect(published).toMatchObject({
      collection: { publishedAt: new Date('2026-12-09T10:00:01.000Z') },
    });
    expect(again).toMatchObject({
      collection: { publishedAt: new Date('2026-12-09T10:00:01.000Z') },
    });
    expect(hidden).toMatchObject({ collection: { publishedAt: null } });
  });

  it('deletes at the current version only', async () => {
    const bed = collectionsTestbed();
    const created = valueOf(
      await bed.useCases.createCollection.execute({ title: 'A', kind: 'manual' }),
    );

    expect(valueOf(await bed.useCases.deleteCollection.execute(created.id, 2))).toMatchObject({
      kind: 'conflict',
    });
    expect(valueOf(await bed.useCases.deleteCollection.execute(created.id, 1))).toEqual({
      kind: 'deleted',
    });
    expect(bed.events.at(-1)).toMatchObject({ kind: 'deleted', collectionId: created.id });
  });
});

describe('the products of a manual collection (CAT-004)', () => {
  it('are set, reordered and removed in one change, and listed in the merchant’s order', async () => {
    const bed = collectionsTestbed();
    const [a, b, c] = [
      await product(bed, { title: 'A' }),
      await product(bed, { title: 'B' }),
      await product(bed, { title: 'C' }),
    ];
    const collection = valueOf(
      await bed.useCases.createCollection.execute({ title: 'Picks', kind: 'manual' }),
    );

    valueOf(await bed.useCases.setCollectionProducts.execute(collection.id, 1, [c, a, b]));
    const changed = valueOf(
      await bed.useCases.setCollectionProducts.execute(collection.id, 2, [b, c]),
    );
    const listed = valueOf(
      await bed.useCases.listCollectionProducts.execute(collection.id, null, 10),
    );

    expect(changed).toMatchObject({
      kind: 'changed',
      collection: { productsCount: 2, version: 3 },
    });
    expect(listed.products.map(({ id, position }) => [id, position])).toEqual([
      [b, 1],
      [c, 2],
    ]);
  });

  it('refuses repeated and unknown products by index, and an automated collection', async () => {
    const bed = collectionsTestbed();
    const a = await product(bed, { title: 'A' });
    const manual = valueOf(
      await bed.useCases.createCollection.execute({ title: 'M', kind: 'manual' }),
    );
    const automated = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'R',
        kind: 'automated',
        rules: [SUMMER],
      }),
    );

    const invalid = errorOf(
      await bed.useCases.setCollectionProducts.execute(manual.id, 1, [
        a,
        a,
        bed.catalog.addImage(),
      ]),
    );
    const ruled = errorOf(await bed.useCases.setCollectionProducts.execute(automated.id, 1, [a]));

    expect(invalid.issues.map(({ path, code }) => [path, code])).toEqual([
      ['productIds[1]', 'duplicate'],
      ['productIds[2]', 'not_found'],
    ]);
    expect(ruled.code).toBe('conflict');
  });

  it('sorts by title, price and creation, and pages after the last product', async () => {
    const bed = collectionsTestbed();
    const ids: Uuid[] = [];
    for (const [title, price] of [
      ['Beta', 300],
      ['Alpha', 100],
      ['Gamma', 200],
    ] as const) {
      ids.push(await product(bed, { title, variants: [{ priceAmount: price }] }));
      bed.catalog.clock.advance(1_000);
    }
    const collection = valueOf(
      await bed.useCases.createCollection.execute({ title: 'M', kind: 'manual' }),
    );
    valueOf(await bed.useCases.setCollectionProducts.execute(collection.id, 1, ids));
    const titles = async (
      sortOrder: 'title_asc' | 'price_desc' | 'created_desc',
      version: number,
    ) => {
      valueOf(await bed.useCases.updateCollection.execute(collection.id, version, { sortOrder }));
      const { products } = valueOf(
        await bed.useCases.listCollectionProducts.execute(collection.id, null, 10),
      );
      return products.map(({ title }) => title);
    };

    expect(await titles('title_asc', 2)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(await titles('price_desc', 3)).toEqual(['Beta', 'Gamma', 'Alpha']);
    expect(await titles('created_desc', 4)).toEqual(['Gamma', 'Alpha', 'Beta']);
    const first = valueOf(
      await bed.useCases.listCollectionProducts.execute(collection.id, null, 1),
    );
    const [last] = first.products;
    if (last === undefined) throw new Error('no product');
    const next = valueOf(
      await bed.useCases.listCollectionProducts.execute(
        collection.id,
        { value: last.sortValue, id: last.id },
        5,
      ),
    );
    expect(next.products.map(({ title }) => title)).toEqual(['Alpha', 'Beta']);
  });
});

describe('the products of an automated collection (CAT-005)', () => {
  it('are matched by a rebuild after the collection is created, once', async () => {
    const bed = collectionsTestbed();
    const summer = await product(bed, { title: 'Shirt', tags: ['Summer'] });
    await product(bed, { title: 'Coat', tags: ['winter'] });
    const collection = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Summer',
        kind: 'automated',
        rules: [SUMMER],
      }),
    );

    await bed.membership.collectionChanged(collection.id);
    await bed.membership.collectionChanged(collection.id);

    const found = valueOf(await bed.useCases.getCollection.execute(collection.id));
    expect(found).toMatchObject({ productsCount: 1, membershipRevision: 1 });
    expect([...(await bed.collections.matchedProducts(collection.id))]).toEqual([summer]);
    expect(bed.events.filter(({ kind }) => kind === 'updated')).toHaveLength(1);
  });

  it('follow a product that changes, and let it go when deleted', async () => {
    const bed = collectionsTestbed();
    const collection = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Summer',
        kind: 'automated',
        rules: [SUMMER],
      }),
    );
    await bed.membership.collectionChanged(collection.id);
    const created = valueOf(
      await bed.catalog.useCases.createProduct.execute(TEST_STORE, {
        title: 'Hat',
        tags: ['summer'],
      }),
    );

    await bed.membership.productChanged(created.id);
    expect([...(await bed.collections.matchedCollectionsOf(created.id))]).toEqual([collection.id]);
    valueOf(await bed.catalog.useCases.updateProduct.execute(created.id, 1, { tags: [] }));
    await bed.membership.productChanged(created.id);
    expect(await bed.collections.matchedCollectionsOf(created.id)).toEqual(new Set());

    valueOf(await bed.catalog.useCases.updateProduct.execute(created.id, 2, { tags: ['SUMMER'] }));
    await bed.membership.productChanged(created.id);
    valueOf(await bed.catalog.useCases.deleteProduct.execute(created.id, 3));
    await bed.membership.productDeleted(created.id);
    expect(bed.collections.memberships).toEqual([]);
    // Joined, left, joined again, deleted.
    expect(bed.events.filter(({ kind }) => kind === 'updated')).toHaveLength(4);
  });

  it('follow stock, counting only tracked variants', async () => {
    const bed = collectionsTestbed();
    const collection = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'In stock',
        kind: 'automated',
        rules: [{ field: 'stock', relation: 'greater_than', value: 0 }],
      }),
    );
    await bed.membership.collectionChanged(collection.id);
    const created = valueOf(
      await bed.catalog.useCases.createProduct.execute(TEST_STORE, { title: 'Lamp' }),
    );
    const [variant] = created.variants;
    if (variant === undefined) throw new Error('no variant');

    bed.stock.set(variant.id, 4);
    await bed.membership.stockChanged(variant.id);
    expect(await bed.collections.matchedCollectionsOf(created.id)).toEqual(
      new Set([collection.id]),
    );
    bed.stock.set(variant.id, 0);
    await bed.membership.stockChanged(variant.id);
    expect(await bed.collections.matchedCollectionsOf(created.id)).toEqual(new Set());
  });

  it('are matched again when the rules change, and when an operator asks', async () => {
    const bed = collectionsTestbed();
    const shirt = await product(bed, { title: 'Shirt', vendor: 'Acme' });
    const coat = await product(bed, { title: 'Coat', vendor: 'Other' });
    const collection = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'Acme',
        kind: 'automated',
        rules: [{ field: 'vendor', relation: 'equals', value: 'acme' }],
      }),
    );
    await bed.membership.collectionChanged(collection.id);

    valueOf(
      await bed.useCases.updateCollection.execute(collection.id, 1, {
        rules: [{ field: 'vendor', relation: 'equals', value: 'other' }],
      }),
    );
    expect(valueOf(await bed.useCases.getCollection.execute(collection.id))).toMatchObject({
      rulesRevision: 2,
      membershipRevision: 1,
    });
    await bed.membership.collectionChanged(collection.id);
    expect([...(await bed.collections.matchedProducts(collection.id))]).toEqual([coat]);

    bed.collections.memberships = [];
    bed.events.length = 0;
    expect(await bed.membership.requestRebuild()).toEqual([
      { id: collection.id, handle: 'acme', kind: 'automated' },
    ]);
    expect(bed.events).toEqual([{ kind: 'updated', collectionId: collection.id, handle: 'acme' }]);
    await bed.membership.collectionChanged(collection.id);
    expect([...(await bed.collections.matchedProducts(collection.id))]).toEqual([coat]);
    expect(shirt).not.toBe(coat);
  });
});

describe('previewing rules: the live match count of the rule builder (P2.6.3)', () => {
  it('counts the products the rules match now, with stock, without saving anything', async () => {
    const bed = collectionsTestbed();
    await product(bed, { title: 'Summer shirt', tags: ['summer'] });
    await product(bed, { title: 'Summer hat', tags: ['Summer'], vendor: 'Acme' });
    await product(bed, { title: 'Coat', tags: ['winter'], vendor: 'Acme' });
    const lamp = valueOf(
      await bed.catalog.useCases.createProduct.execute(TEST_STORE, { title: 'Lamp' }),
    );
    const [variant] = lamp.variants;
    if (variant === undefined) throw new Error('no variant');
    bed.stock.set(variant.id, 3);
    const count = async (rules: readonly CollectionRule[], rulesMatch: 'all' | 'any' = 'all') =>
      (await bed.useCases.previewCollectionRules.execute(rules, rulesMatch)).count;

    expect(await count([SUMMER])).toBe(2);
    expect(await count([SUMMER, { field: 'vendor', relation: 'equals', value: 'acme' }])).toBe(1);
    expect(
      await count([SUMMER, { field: 'vendor', relation: 'equals', value: 'acme' }], 'any'),
    ).toBe(3);
    expect(await count([{ field: 'stock', relation: 'greater_than', value: 0 }])).toBe(1);
    expect(await count([])).toBe(0);
    expect(bed.collections.rows.size).toBe(0);
    expect(bed.events).toEqual([]);
  });

  it('counts past one batch of products', async () => {
    const bed = collectionsTestbed();
    for (let index = 0; index < 501; index += 1) {
      await product(bed, { title: `Shirt ${String(index)}`, tags: ['summer'] });
    }
    expect((await bed.useCases.previewCollectionRules.execute([SUMMER], 'all')).count).toBe(501);
  });
});

describe('collection images and the media library (MED-003)', () => {
  it('counts a collection that shows an image, and takes it off when the image is deleted', async () => {
    const bed = collectionsTestbed();
    const image = bed.catalog.addImage();
    const collection = valueOf(
      await bed.useCases.createCollection.execute({
        title: 'A',
        kind: 'manual',
        imageMediaId: image,
      }),
    );
    expect(collection.image?.id).toBe(image);

    expect(await bed.useCases.mediaReferences.usesOf(image)).toBe(1);
    await bed.useCases.mediaReferences.release(image);

    expect(valueOf(await bed.useCases.getCollection.execute(collection.id))).toMatchObject({
      imageMediaId: null,
      image: null,
      version: 2,
    });
    expect(bed.events.at(-1)).toMatchObject({ kind: 'updated', collectionId: collection.id });
  });
});
