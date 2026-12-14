import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { PRODUCT_INDEX_SETTINGS } from '../domain/index-settings.ts';
import { searchTestbed, TEST_STORE } from '../test-support/search-testbed.ts';

const LIVE = 'test_products';

function documentIds(bed: ReturnType<typeof searchTestbed>, index = LIVE): string[] {
  return [...(bed.engine.indexes.get(index)?.keys() ?? [])].sort();
}

describe('queuing changes (P2.5.3)', () => {
  it('queues products, the product of a variant, and collections, once each', async () => {
    const bed = searchTestbed();
    const product = bed.addProduct();
    const [variant] = product.variants;
    const collection = bed.newId();

    expect(await bed.indexing.recordChange('product', product.id)).toBe(true);
    expect(await bed.indexing.recordChange('variant', variant?.id ?? bed.newId())).toBe(true);
    expect(await bed.indexing.recordChange('collection', collection)).toBe(true);
    expect(await bed.indexing.recordChange('variant', bed.newId())).toBe(false);

    expect(await bed.queue.oldest(10)).toEqual([
      { kind: 'product', targetId: product.id, revision: 2 },
      { kind: 'collection', targetId: collection, revision: 1 },
    ]);
  });
});

describe('a sync (P2.5.3)', () => {
  it('indexes changed products with their stock, image and collections, and removes deleted ones', async () => {
    const bed = searchTestbed();
    const image = bed.newId();
    bed.images.set(image, { alt: 'Lamp', url: 'https://cdn.example/lamp.webp' });
    const lamp = bed.addProduct({ title: 'Lamp', mediaIds: [image] });
    const [variant] = lamp.variants;
    bed.forSale.set(variant?.id ?? bed.newId(), true);
    const collection = bed.newId();
    bed.collections.set(collection, [lamp.id]);
    const doomed = bed.addProduct({ title: 'Doomed' });
    await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    bed.products.delete(doomed.id);
    await bed.indexing.recordChange('product', lamp.id);
    await bed.indexing.recordChange('product', doomed.id);

    expect(await bed.indexing.sync(TEST_STORE, bed.inStore)).toEqual({
      indexed: 1,
      removed: 1,
      more: false,
    });

    expect(documentIds(bed)).toEqual([lamp.id]);
    expect(bed.engine.indexes.get(LIVE)?.get(lamp.id)).toMatchObject({
      title: 'Lamp',
      available: true,
      collection_ids: [encodeTypeId(ID_PREFIXES.collection, collection)],
      image: { url: 'https://cdn.example/lamp.webp', alt: 'Lamp' },
    });
    expect(bed.queue.entries).toEqual([]);
    expect(bed.engine.settings.get(LIVE)).toBe(PRODUCT_INDEX_SETTINGS);
  });

  it('creates the index before it reads it, when the first change is a collection’s', async () => {
    const bed = searchTestbed();
    const product = bed.addProduct();
    const collection = bed.newId();
    bed.collections.set(collection, [product.id]);
    await bed.indexing.recordChange('collection', collection);

    const outcome = await bed.indexing.sync(TEST_STORE, bed.inStore);

    expect(outcome).toMatchObject({ indexed: 1, more: false });
    expect(bed.engine.indexes.get(LIVE)?.has(product.id)).toBe(true);
    expect(await searchTestbed().indexing.pruneStore(TEST_STORE, bed.inStore)).toBe(0);
  });

  it('indexes a collection’s products, and those whose documents still name it', async () => {
    const bed = searchTestbed();
    const [kept, left] = [bed.addProduct(), bed.addProduct()];
    const collection = bed.newId();
    bed.collections.set(collection, [kept.id, left.id]);
    await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    const named = encodeTypeId(ID_PREFIXES.collection, collection);
    expect(bed.engine.indexes.get(LIVE)?.get(left.id)?.collection_ids).toEqual([named]);

    // The collection is deleted: its rows go with it, and only the index remembers `left`.
    bed.collections.delete(collection);
    await bed.indexing.recordChange('collection', collection);
    await bed.indexing.sync(TEST_STORE, bed.inStore);

    expect(bed.engine.indexes.get(LIVE)?.get(left.id)?.collection_ids).toEqual([]);
    expect(bed.engine.indexes.get(LIVE)?.get(kept.id)?.collection_ids).toEqual([]);
  });

  it('rewrites only the products whose membership of a changed collection the index has wrong', async () => {
    const bed = searchTestbed();
    const [member, joining] = [bed.addProduct(), bed.addProduct()];
    const collection = bed.newId();
    bed.collections.set(collection, [member.id]);
    await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    const before = bed.engine.indexes.get(LIVE)?.get(member.id);
    bed.products.set(member.id, { ...member, title: 'Renamed meanwhile' });

    bed.collections.set(collection, [member.id, joining.id]);
    await bed.indexing.recordChange('collection', collection);
    expect(await bed.indexing.sync(TEST_STORE, bed.inStore)).toMatchObject({ indexed: 1 });

    expect(bed.engine.indexes.get(LIVE)?.get(member.id)).toBe(before);
    expect(bed.engine.indexes.get(LIVE)?.get(joining.id)?.collection_ids).toEqual([
      encodeTypeId(ID_PREFIXES.collection, collection),
    ]);
  });

  it('keeps the queued changes when the engine fails, and a change that arrives meanwhile', async () => {
    const bed = searchTestbed();
    const lamp = bed.addProduct();
    await bed.indexing.recordChange('product', lamp.id);
    bed.engine.failNextWrite = true;

    await expect(bed.indexing.sync(TEST_STORE, bed.inStore)).rejects.toThrow(/unreachable/u);
    expect(await bed.queue.count()).toBe(1);

    const read = await bed.queue.oldest(10);
    await bed.indexing.recordChange('product', lamp.id);
    await bed.queue.remove(read);
    expect(await bed.queue.oldest(10)).toEqual([
      { kind: 'product', targetId: lamp.id, revision: 2 },
    ]);
    expect(await bed.indexing.sync(TEST_STORE, bed.inStore)).toMatchObject({ indexed: 1 });
    expect(documentIds(bed)).toEqual([lamp.id]);
  });

  it('says when changes remain after its passes, so that the job runs again', async () => {
    const bed = searchTestbed();
    for (let index = 0; index < 2_100; index += 1) {
      await bed.indexing.recordChange('product', bed.newId());
    }
    expect(await bed.indexing.sync(TEST_STORE, bed.inStore)).toEqual({
      indexed: 0,
      removed: 2_000,
      more: true,
    });
    expect(await bed.indexing.sync(TEST_STORE, bed.inStore)).toMatchObject({ more: false });
  });
});

describe('reindexing (P2.5.4)', () => {
  it('rewrites a store in place, page by page, and prunes what is gone', async () => {
    const bed = searchTestbed();
    const products = Array.from({ length: 501 }, () => bed.addProduct());
    let page = await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    expect(page.written).toBe(500);
    expect(page.next).not.toBeNull();
    page = await bed.indexing.reindexStorePage(TEST_STORE, page.next, bed.inStore);
    expect(page).toEqual({ next: null, written: 1 });

    const [gone] = products;
    if (gone === undefined) throw new Error('no product');
    bed.products.delete(gone.id);
    expect(await bed.indexing.pruneStore(TEST_STORE, bed.inStore)).toBe(1);
    expect(documentIds(bed)).toHaveLength(500);
    expect(documentIds(bed)).not.toContain(gone.id);
  });

  it('builds a new index for every store, written to by syncs meanwhile, and swaps it in', async () => {
    const bed = searchTestbed();
    const lamp = bed.addProduct({ title: 'Lamp' });
    await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    await bed.engine.ensureIndex(`${LIVE}_left_behind`, PRODUCT_INDEX_SETTINGS);
    const stale = bed.newId();
    await bed.engine.upsert(LIVE, [
      { ...(bed.engine.indexes.get(LIVE)?.get(lamp.id) ?? never()), id: stale },
    ]);

    const built = (await bed.indexing.beginFullReindex('r7')) ?? never();
    expect(built).toBe(`${LIVE}_r7`);
    expect(bed.target.value).toBe(built);
    expect([...bed.engine.indexes.keys()].sort()).toEqual([LIVE, built]);
    expect(await bed.indexing.fullReindexPage(TEST_STORE, built, null, bed.inStore)).toEqual({
      next: null,
      written: 1,
    });
    // A change during the reindex reaches both indexes.
    const shade = bed.addProduct({ title: 'Shade' });
    await bed.indexing.recordChange('product', shade.id);
    await bed.indexing.sync(TEST_STORE, bed.inStore);
    expect(documentIds(bed, built)).toEqual([lamp.id, shade.id].sort());

    expect(await bed.indexing.finishFullReindex(built)).toBe(true);

    expect(bed.target.value).toBeNull();
    expect([...bed.engine.indexes.keys()]).toEqual([LIVE]);
    expect(documentIds(bed)).toEqual([lamp.id, shade.id].sort());
  });

  it('lets one reindex of every store run at a time, and stops one that lost its flag', async () => {
    const bed = searchTestbed();
    bed.addProduct();
    const first = (await bed.indexing.beginFullReindex('r1')) ?? never();
    expect(await bed.indexing.beginFullReindex('r2')).toBeNull();
    expect(bed.target.value).toBe(first);

    // The first run's flag expires, and a later run starts.
    bed.target.value = null;
    const second = (await bed.indexing.beginFullReindex('r3')) ?? never();
    expect(bed.engine.indexes.has(first)).toBe(false);
    expect(await bed.indexing.fullReindexPage(TEST_STORE, first, null, bed.inStore)).toBeNull();
    expect(bed.engine.indexes.has(first)).toBe(false);
    expect(await bed.indexing.finishFullReindex(first)).toBe(false);
    expect(bed.target.value).toBe(second);
    expect(await bed.indexing.fullReindexPage(TEST_STORE, second, null, bed.inStore)).toEqual({
      next: null,
      written: 1,
    });
    expect(await bed.indexing.finishFullReindex(second)).toBe(true);
    expect(documentIds(bed)).toHaveLength(1);
  });
});

describe('the consistency check (P2.5.5)', () => {
  it('finds a store consistent, drifted, or with changes still queued', async () => {
    const bed = searchTestbed();
    bed.addProduct();
    await bed.indexing.reindexStorePage(TEST_STORE, null, bed.inStore);
    expect(await bed.indexing.check(TEST_STORE, bed.inStore)).toEqual({
      outcome: 'consistent',
      database: 1,
      index: 1,
    });

    const added = bed.addProduct();
    expect(await bed.indexing.check(TEST_STORE, bed.inStore)).toEqual({
      outcome: 'drift',
      database: 2,
      index: 1,
    });

    await bed.indexing.recordChange('product', added.id);
    expect(await bed.indexing.check(TEST_STORE, bed.inStore)).toMatchObject({
      outcome: 'pending',
    });
    expect(bed.syncRequests).toEqual([TEST_STORE]);
  });
});

function never(): never {
  throw new Error('missing document');
}
