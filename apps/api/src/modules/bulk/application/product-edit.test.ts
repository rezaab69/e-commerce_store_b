import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { bulkTestbed, TEST_STORE, TEST_USER } from '../test-support/testbed.ts';
import type { BulkActor } from './jobs.ts';
import type { ProductEdit } from './ports.ts';
import { createBulkUseCases } from './use-cases.ts';

const EDITOR: BulkActor = {
  userId: TEST_USER,
  may: (permission) => ['products:read', 'products:write'].includes(permission),
};

async function world(count = 3) {
  const bed = bulkTestbed();
  const useCases = createBulkUseCases(bed.deps);
  const ids: Uuid[] = [];
  const add = async (index: number) => {
    const handle = `product-${String(index)}`;
    const made = await bed.deps.catalog.importProduct(TEST_STORE, {
      handle,
      title: handle,
      status: index % 2 === 0 ? 'active' : 'draft',
      tags: ['Summer'],
      variants: [{ sku: handle, optionValues: [], priceAmount: 1_000 * (index + 1) }],
    });
    if (made.ok) ids.push(made.value.productId);
    bed.clock.advance(1_000);
  };
  for (let index = 0; index < count; index += 1) await add(index);

  const start = async (
    changes: ProductEdit,
    products: { ids: Uuid[] } | { filters: Record<string, string> } = { filters: {} },
  ) => {
    const created = await useCases.createBulkJob.execute(TEST_STORE, EDITOR, {
      kind: 'product_edit',
      products,
      changes,
    });
    if (!created.ok) throw new Error(created.error.message);
    return created.value.job.id;
  };
  const run = async (id: Uuid) => {
    await useCases.runBulkJob.execute(TEST_STORE, id, bed.inStore);
    return bed.jobs.rows.get(id);
  };
  const prices = () =>
    [...bed.state.products.values()].map(({ variants }) => [
      variants?.[0]?.priceAmount,
      variants?.[0]?.compareAtAmount ?? null,
    ]);
  return { bed, useCases, ids, add, start, run, prices };
}

const RAISE = { price: { kind: 'by_percentage', bps: 1_000 } } as const;

describe('editing many products (P8.7.5)', () => {
  it('changes the prices of all, and keeps the old one to compare', async () => {
    const { start, run, prices } = await world();
    const job = await run(await start({ ...RAISE, compareAtPrice: 'previous_price' }));

    expect(job).toMatchObject({ status: 'succeeded', summary: { updated: 3, failed: 0 } });
    expect(prices()).toEqual([
      [1_100, 1_000],
      [2_200, 2_000],
      [3_300, 3_000],
    ]);
  });

  it('takes only the products it names, or the filters find', async () => {
    const { bed, ids, start, run } = await world();
    const [first] = ids;
    if (first === undefined) throw new Error('No product');
    await run(await start({ vendor: 'Acme' }, { ids: [first] }));
    await run(await start({ status: 'archived' }, { filters: { status: 'draft' } }));

    expect(
      [...bed.state.products.values()].map(({ status, vendor }) => [status, vendor ?? null]),
    ).toEqual([
      ['active', 'Acme'],
      ['archived', null],
      ['active', null],
    ]);
  });

  it('adds and removes tags, case aside, and counts what stays the same', async () => {
    const { bed, start, run } = await world(1);
    const edit = { addTags: ['Sale', 'sale', 'SUMMER'], removeTags: ['summer'] };
    await run(await start({ addTags: ['Sale'], removeTags: ['summer'] }));
    expect(bed.state.products.get('product-0')?.tags).toEqual(['Sale']);
    const again = await run(await start({ addTags: ['sale'] }));
    expect(again?.summary).toMatchObject({ updated: 0, unchanged: 1 });
    await run(await start(edit));
    expect(bed.state.products.get('product-0')?.tags).toEqual(['Sale', 'SUMMER']);
  });

  it('reports a price below zero, and goes on', async () => {
    const { bed, start, run, prices } = await world();
    const id = await start({ price: { kind: 'by_amount', amount: -1_500 } });
    const job = await run(id);

    expect(job).toMatchObject({ status: 'succeeded', summary: { updated: 2, failed: 1 } });
    expect(await bed.deps.jobs().issues(id)).toMatchObject([
      { item: 'product-0', column: 'Variant Price' },
    ]);
    expect(prices()).toEqual([
      [1_000, null],
      [500, null],
      [1_500, null],
    ]);
  });

  it('goes on where a worker stopped, and raises no price twice', async () => {
    const { bed, start, run, prices } = await world();
    const id = await start(RAISE);
    const { inStore } = bed;
    let units = 0;
    const dying: typeof inStore = (fn) => {
      units += 1;
      if (units > 4) throw new Error('The worker stopped');
      return inStore(fn);
    };
    const { runBulkJob } = createBulkUseCases(bed.deps);
    await expect(runBulkJob.execute(TEST_STORE, id, dying)).rejects.toThrow('stopped');
    const changed = prices().filter(([price], index) => price !== 1_000 * (index + 1));
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThan(3);

    expect(await run(id)).toMatchObject({ status: 'succeeded', progressCurrent: 3 });
    expect(prices().map(([price]) => price)).toEqual([1_100, 2_200, 3_300]);
  });

  it('leaves products alone that were made after it was asked for', async () => {
    const { bed, add, start, run, prices } = await world(2);
    const id = await start(RAISE);
    bed.clock.advance(1);
    await add(2);
    await run(id);
    expect(prices().map(([price]) => price)).toEqual([1_100, 2_200, 3_000]);
  });

  it('needs the permission to change products', async () => {
    const { useCases } = await world(1);
    const reader: BulkActor = { userId: null, may: (permission) => permission === 'products:read' };
    expect(
      await useCases.createBulkJob.execute(TEST_STORE, reader, {
        kind: 'product_edit',
        products: { filters: {} },
        changes: { vendor: null },
      }),
    ).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });
});
