import {
  appError,
  createUuidV7Generator,
  type CurrencyCode,
  err,
  notFoundError,
  ok,
  type Uuid,
} from '@sb/core';
import { describe, expect, it } from 'vitest';

import { SampleData, type SampleDataDependencies, type SampleRecord } from './sample-data.ts';

const ids = createUuidV7Generator();
const STORE = { id: ids.next(), currency: 'EUR' as CurrencyCode, locale: 'en' };

/** Products and collections by identifier, as far as samples read them. */
function testbed({ limit = 100 } = {}) {
  const products = new Map<Uuid, { version: number; amounts: (number | null | undefined)[] }>();
  const collections = new Map<Uuid, { version: number; products: readonly Uuid[] }>();
  let records: readonly SampleRecord[] = [];
  const fake = {
    products: {
      createProduct: {
        execute: (
          _store: Uuid,
          { variants }: { variants?: readonly Record<string, unknown>[] },
        ) => {
          if (products.size >= limit) {
            return Promise.resolve(err(appError('plan_limit_exceeded', 'Full.')));
          }
          const id = ids.next();
          const [variant] = variants ?? [];
          products.set(id, {
            version: 1,
            amounts: [variant?.priceAmount, variant?.compareAtAmount] as number[],
          });
          return Promise.resolve(ok({ id, version: 1 }));
        },
      },
      getProduct: { execute: (id: Uuid) => read(products, id) },
      deleteProduct: { execute: (id: Uuid) => Promise.resolve(ok(products.delete(id))) },
    },
    collections: {
      createCollection: {
        execute: () => {
          const id = ids.next();
          collections.set(id, { version: 1, products: [] });
          return Promise.resolve(ok({ id, version: 1 }));
        },
      },
      getCollection: { execute: (id: Uuid) => read(collections, id) },
      deleteCollection: { execute: (id: Uuid) => Promise.resolve(ok(collections.delete(id))) },
      setCollectionProducts: {
        execute: (id: Uuid, version: number, productIds: readonly Uuid[]) => {
          collections.set(id, { version: version + 1, products: productIds });
          return Promise.resolve(ok({ kind: 'updated' }));
        },
      },
    },
    records: () => ({
      list: () => Promise.resolve(records),
      add: (added: readonly SampleRecord[]) => {
        records = [...records, ...added];
        return Promise.resolve();
      },
      clear: () => {
        records = [];
        return Promise.resolve();
      },
    }),
  };
  return {
    // The use cases answer whole products; samples read their identifier and version alone.
    samples: new SampleData(fake as unknown as SampleDataDependencies),
    products,
    collections,
  };
}

function read<T extends { version: number }>(rows: ReadonlyMap<Uuid, T>, id: Uuid) {
  const row = rows.get(id);
  return Promise.resolve(row === undefined ? err(notFoundError('It')) : ok({ id, ...row }));
}

describe('sample data (P5.9.2)', () => {
  it('fills two collections, priced in whole units of the store’s currency', async () => {
    const { samples, products, collections } = testbed();
    await expect(samples.add(STORE)).resolves.toEqual(ok({ products: 6, collections: 2 }));
    expect([...products.values()].map(({ amounts }) => amounts)).toContainEqual([6_400, 7_900]);
    expect([...collections.values()].map((row) => row.products.length)).toEqual([3, 3]);

    const yen = testbed();
    await yen.samples.add({ ...STORE, currency: 'JPY', locale: 'xx' });
    expect([...yen.products.values()].map(({ amounts }) => amounts)).toContainEqual([64, 79]);
  });

  it('is added once, and again after it is gone', async () => {
    const { samples, products, collections } = testbed();
    await samples.add(STORE);
    await expect(samples.add(STORE)).resolves.toMatchObject({ error: { code: 'conflict' } });
    products.clear();
    collections.clear();
    await expect(samples.counts()).resolves.toEqual({ products: 0, collections: 0 });
    await expect(samples.add(STORE)).resolves.toMatchObject({ ok: true });
  });

  it('removes the samples that are left, and nothing else', async () => {
    const { samples, products, collections } = testbed();
    const own = ids.next();
    products.set(own, { version: 4, amounts: [] });
    await samples.add(STORE);
    const [, first = own] = products.keys();
    products.delete(first);
    await expect(samples.remove()).resolves.toEqual({ products: 5, collections: 2 });
    expect([...products.keys()]).toEqual([own]);
    expect(collections.size).toBe(0);
  });

  it('gives the plan’s refusal when the store has no room', async () => {
    const { samples } = testbed({ limit: 3 });
    await expect(samples.add(STORE)).resolves.toMatchObject({
      error: { code: 'plan_limit_exceeded' },
    });
  });
});
