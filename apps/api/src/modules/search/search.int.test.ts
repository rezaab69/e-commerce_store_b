// Search indexing end to end (P2-WP5 Verify): HTTP into the API and the worker, with PostgreSQL,
// Valkey and Meilisearch in containers. Product, stock and collection changes reach the index
// within five seconds; a search of one store never returns another's products; reindexes of one
// store and of every store, and the consistency check, put a damaged index right.
import { randomUUID } from 'node:crypto';

import { etagOf } from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { enqueueJob, producerQueueOptions } from '../../runtime/queue/job.ts';
import { PRODUCT_INDEX_SETTINGS } from './domain/index-settings.ts';
import type { ProductDocument } from './domain/product-document.ts';
import { MeilisearchEngine } from './infrastructure/meilisearch-engine.ts';
import {
  reindexRun,
  requestFullReindex,
  requestStoreReindex,
  searchCheckJob,
} from './infrastructure/search-jobs.ts';

/** The Verify step's bound: a change is in the index within this. */
const INDEXED_WITHIN_MS = 5_000;

let harness: Harness;
let merchant: Merchant;
let engine: MeilisearchEngine;
let queue: Queue;
let index: string;

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('search');
  engine = new MeilisearchEngine({
    url: harness.env.MEILISEARCH_URL,
    apiKey: harness.env.MEILISEARCH_API_KEY,
  });
  queue = new Queue('search-index', producerQueueOptions(harness.env, 'sb-test-search'));
  index = `${harness.env.SEARCH_INDEX_PREFIX}_products`;
  // The worker creates it with its first write; the tests read it before.
  await engine.ensureIndex(index, PRODUCT_INDEX_SETTINGS);
});

afterAll(async () => {
  await queue.close();
  await harness.close();
});

type Body = Record<string, unknown>;

async function call(
  owner: Merchant,
  method: string,
  suffix: string,
  options: { body?: unknown; version?: number } = {},
) {
  return harness.call(method, `/admin/v1/stores/${owner.storeId}${suffix}`, {
    cookie: owner.cookie,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.version === undefined ? {} : { headers: { 'if-match': etagOf(options.version) } }),
  });
}

async function create(owner: Merchant, suffix: string, body: Body): Promise<Body> {
  const created = await call(owner, 'POST', suffix, { body });
  expect(created.status, created.text).toBe(201);
  return created.body;
}

function uuidOf(typeId: unknown): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.product, String(typeId));
  if (!decoded.ok) throw new Error(`Not a product: ${String(typeId)}`);
  return decoded.value;
}

/** The product's document in the store's slice of the index, or undefined. */
async function documentOf(
  owner: Merchant,
  productId: Uuid,
  title: string,
): Promise<ProductDocument | undefined> {
  const { hits } = await engine.search(index, owner.storeUuid, {
    q: title,
    filter: {},
    limit: 20,
    offset: 0,
  });
  return hits.find(({ id }) => id === productId);
}

/** Waits until `check` holds, for at most `within` ms; how long it took. */
async function eventually(check: () => Promise<boolean>, within: number): Promise<number> {
  const started = performance.now();
  for (;;) {
    if (await check()) return performance.now() - started;
    if (performance.now() - started > within) {
      throw new Error(`Not within ${String(within)} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('the product index follows the catalog (P2.5.3, P2-WP5 Verify)', () => {
  it('within five seconds of product, stock and collection changes', async () => {
    const title = `Lantern ${randomUUID().slice(0, 8)}`;
    const product = await create(merchant, '/products', {
      title,
      vendor: 'Lumen',
      tags: ['outdoor'],
      variants: [{ price: { amount: 2_400 } }],
    });
    const id = uuidOf(product.id);
    const timings: Record<string, number> = {};

    timings.created = await eventually(
      async () => (await documentOf(merchant, id, title)) !== undefined,
      INDEXED_WITHIN_MS,
    );
    expect(await documentOf(merchant, id, title)).toMatchObject({
      store_id: merchant.storeUuid,
      product_id: product.id,
      title,
      vendor: 'Lumen',
      tags: ['outdoor'],
      price_min: 2_400,
      price_max: 2_400,
      // Tracked variants start at zero, and do not sell what is not there.
      available: false,
      collection_ids: [],
    });

    const renamed = `${title} XL`;
    const updated = await call(merchant, 'PATCH', `/products/${String(product.id)}`, {
      body: { title: renamed },
      version: Number(product.version),
    });
    expect(updated.status, updated.text).toBe(200);
    timings.updated = await eventually(
      async () => (await documentOf(merchant, id, renamed))?.title === renamed,
      INDEXED_WITHIN_MS,
    );

    const [variant] = product.variants as { id: string }[];
    const adjusted = await call(merchant, 'POST', '/inventory/adjustments', {
      body: { reason: 'received', changes: [{ variantId: variant?.id, onHand: 3 }] },
    });
    expect(adjusted.status, adjusted.text).toBe(200);
    timings.stocked = await eventually(
      async () => (await documentOf(merchant, id, renamed))?.available === true,
      INDEXED_WITHIN_MS,
    );

    const collection = await create(merchant, '/collections', { title: `Lights ${title}` });
    const added = await call(merchant, 'PUT', `/collections/${String(collection.id)}/products`, {
      body: { productIds: [product.id] },
      version: 1,
    });
    expect(added.status, added.text).toBe(200);
    timings.collected = await eventually(
      async () =>
        (await documentOf(merchant, id, renamed))?.collection_ids.includes(
          String(collection.id),
        ) === true,
      INDEXED_WITHIN_MS,
    );

    const deletedCollection = await call(
      merchant,
      'DELETE',
      `/collections/${String(collection.id)}`,
      { version: 2 },
    );
    expect(deletedCollection.status, deletedCollection.text).toBe(204);
    timings.uncollected = await eventually(
      async () => (await documentOf(merchant, id, renamed))?.collection_ids.length === 0,
      INDEXED_WITHIN_MS,
    );

    const current = await call(merchant, 'GET', `/products/${String(product.id)}`);
    const deleted = await call(merchant, 'DELETE', `/products/${String(product.id)}`, {
      version: Number(current.body.version),
    });
    expect(deleted.status, deleted.text).toBe(204);
    timings.deleted = await eventually(
      async () => (await documentOf(merchant, id, renamed)) === undefined,
      INDEXED_WITHIN_MS,
    );

    // The measurement, for the checklist's results.
    process.stdout.write(
      `search index followed changes in ${Object.entries(timings)
        .map(([change, ms]) => `${change} ${ms.toFixed(0)} ms`)
        .join(', ')}\n`,
    );
  });
});

describe('the store filter of every query (ADR-010, P2-WP5 Verify)', () => {
  it('returns nothing of another store, whatever the query asks', async () => {
    const other = await harness.merchantWithStore('search-other');
    const title = `Compass ${randomUUID().slice(0, 8)}`;
    const product = await create(merchant, '/products', { title, vendor: 'North' });
    const id = uuidOf(product.id);
    await eventually(
      async () => (await documentOf(merchant, id, title)) !== undefined,
      INDEXED_WITHIN_MS,
    );

    const query = { q: title, filter: {}, limit: 20, offset: 0 };
    expect(await engine.search(index, other.storeUuid, query)).toEqual({
      hits: [],
      total: 0,
    });
    // A value that tries to close its quotes stays a value.
    const injected = await engine.search(index, other.storeUuid, {
      ...query,
      filter: { vendor: `North" OR store_id = "${merchant.storeUuid}` },
    });
    expect(injected.hits).toEqual([]);
    expect(await engine.count(index, other.storeUuid)).toBe(0);
    expect(await engine.documentIds(index, other.storeUuid, {}, { offset: 0, limit: 10 })).toEqual(
      [],
    );
    expect((await engine.search(index, merchant.storeUuid, query)).hits).toHaveLength(1);
  });
});

describe('reindexing and the consistency check (P2.5.4, P2.5.5)', () => {
  async function indexedIds(owner: Merchant): Promise<string[]> {
    return [
      ...(await engine.documentIds(index, owner.storeUuid, {}, { offset: 0, limit: 1_000 })),
    ].sort();
  }

  async function damagedStore() {
    const owner = await harness.merchantWithStore('search-damaged');
    const products = await Promise.all(
      ['Kettle', 'Teapot'].map((name) => create(owner, '/products', { title: name })),
    );
    const ids = products.map(({ id }) => uuidOf(id)).sort();
    await eventually(
      async () => (await indexedIds(owner)).join() === ids.join(),
      INDEXED_WITHIN_MS,
    );
    // The index loses one document and gains one whose product never existed.
    const [lost] = ids;
    const stray = randomUUID();
    const [kept] = (
      await engine.search(index, owner.storeUuid, {
        q: 'Teapot',
        filter: {},
        limit: 1,
        offset: 0,
      })
    ).hits;
    if (lost === undefined || kept === undefined) throw new Error('nothing indexed');
    await engine.remove(index, [lost]);
    await engine.upsert(index, [{ ...kept, id: stray }]);
    return { owner, ids, stray };
  }

  it('a reindex of one store writes its products and prunes what is gone', async () => {
    const { owner, ids } = await damagedStore();
    await requestStoreReindex(queue, owner.storeUuid, reindexRun(systemClock.now()));
    await eventually(async () => (await indexedIds(owner)).join() === ids.join(), 15_000);
  });

  it('the hourly check finds a drifted store and reindexes it', async () => {
    const { owner, ids } = await damagedStore();
    // A stray and a lost document: the counts agree, so the check sees no drift.
    const known = new Set<string>(ids);
    await engine.remove(index, [(await indexedIds(owner)).find((id) => !known.has(id)) ?? '']);
    await enqueueJob(queue, searchCheckJob, { storeId: owner.storeUuid, data: {} });
    await eventually(async () => (await indexedIds(owner)).join() === ids.join(), 15_000);
  });

  it('a reindex of every store builds a new index and swaps it in, searchable throughout', async () => {
    const title = `Beacon ${randomUUID().slice(0, 8)}`;
    const product = await create(merchant, '/products', { title });
    const id = uuidOf(product.id);
    await eventually(
      async () => (await documentOf(merchant, id, title)) !== undefined,
      INDEXED_WITHIN_MS,
    );
    const run = reindexRun(systemClock.now());
    await requestFullReindex(queue, run);

    const built = new Set<string>();
    await eventually(async () => {
      // Every search during the reindex finds the product.
      expect(await documentOf(merchant, id, title)).toBeDefined();
      for (const name of await engine.indexNames(`${index}_`)) built.add(name);
      const finish = await queue.getJob(`search-reindex-all-${run}-finish`);
      return (await finish?.getState()) === 'completed';
    }, 120_000);
    // The reindex ran: its index came and went, and syncs write to the live index only.
    expect(await engine.indexNames(`${index}_`)).toEqual([]);
    expect(await documentOf(merchant, id, title)).toMatchObject({
      product_id: encodeTypeId(ID_PREFIXES.product, id),
    });
  }, 150_000);

  it('runs one job of the queue at a time across every worker', async () => {
    expect(await queue.getGlobalConcurrency()).toBe(1);
  });
});
