import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { LowStock } from './low-stock.ts';

function bed() {
  const clock = manualClock(new Date('2026-12-01T08:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  /** Of each watched variant: its threshold and what is left. */
  const stock = new Map<Uuid, { threshold: number; left: number }>();
  const notices = new Map<Uuid, Uuid>();
  const told: { id: Uuid; variantIds: readonly Uuid[]; count: number }[] = [];
  const lowStock = new LowStock({
    clock,
    ids,
    inventory: () => ({
      availableOf: (variantIds) =>
        Promise.resolve(new Map(variantIds.map((id) => [id, stock.get(id)?.left ?? 0]))),
      lowStockNotices: (digestId) =>
        Promise.resolve(
          [...notices]
            .filter(([, digest]) => digestId === null || digest === digestId)
            .map(([variantId]) => ({ variantId })),
        ),
      noteLowStock: (digestId, variantIds) => {
        for (const id of variantIds) notices.set(id, digestId);
        return Promise.resolve();
      },
      forgetLowStock: (variantIds) => {
        for (const id of variantIds) notices.delete(id);
        return Promise.resolve();
      },
    }),
    variants: {
      watched: (after, limit) =>
        Promise.resolve(
          [...stock]
            .map(([id, { threshold }]) => ({ id, threshold }))
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .filter(({ id }) => after === null || id > after)
            .slice(0, limit),
        ),
      labels: (variantIds) =>
        Promise.resolve(
          new Map(
            variantIds.map((id) => [
              id,
              { productId: id, productTitle: 'Lamp', title: id.slice(-4), sku: null },
            ]),
          ),
        ),
    },
    told: (digest) => {
      told.push(digest);
      return Promise.resolve();
    },
  });
  const add = (threshold: number, left: number): Uuid => {
    const id = ids.next();
    stock.set(id, { threshold, left });
    return id;
  };
  return { lowStock, stock, told, add };
}

describe('what runs out (INV-005)', () => {
  it('is told once, the least left first, until it is there again', async () => {
    const { lowStock, stock, told, add } = bed();
    const some = add(5, 5);
    const none = add(5, 0);
    add(5, 6);
    expect(await lowStock.digest()).toBe(2);
    expect(told).toMatchObject([{ variantIds: [none, some], count: 2 }]);
    expect(await lowStock.digest()).toBe(0);

    stock.set(none, { threshold: 5, left: 20 });
    expect(await lowStock.digest()).toBe(0);
    stock.set(none, { threshold: 5, left: 3 });
    expect(await lowStock.digest()).toBe(1);
    expect(told.at(-1)).toMatchObject({ variantIds: [none], count: 1 });
  });

  it('says how it is when the email is written, and names fifty at most', async () => {
    const { lowStock, stock, told, add } = bed();
    const [first] = Array.from({ length: 60 }, (_, index) => add(100, index));
    await lowStock.digest();
    expect(told[0]?.variantIds).toHaveLength(50);
    if (first === undefined || told[0] === undefined) throw new Error('nothing was told');
    stock.set(first, { threshold: 100, left: 70 });
    const { items, count } = await lowStock.digested(told[0].id);
    expect(count).toBe(60);
    expect(items).toHaveLength(50);
    expect(items[0]).toMatchObject({ title: 'Lamp', available: 1 });
  });

  it('is nothing in a store that watches nothing', async () => {
    const { lowStock, told } = bed();
    expect(await lowStock.digest()).toBe(0);
    expect(told).toEqual([]);
  });
});
