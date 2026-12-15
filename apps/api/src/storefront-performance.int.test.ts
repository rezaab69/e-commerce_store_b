// The Storefront API on the large store (P3-WP3 Verify): 10,000 products, all in one collection,
// and every kind of read through the API timed against NFR-PERF-03: 200 ms at the 95th percentile
// for reads the API works out, which all of these are until it has a cache of its own (P3-WP9),
// and 50 ms for a read whose answer the caller already has (304). Predictive search and plain
// searches against NFR-PERF-07 (P3-WP7 Verify): 100 ms. The numbers are a regression gate on a
// developer machine or CI runner, not a production benchmark.
import { PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { systemClock } from '@sb/core';
import { largeCatalogLevelsStatement, largeCatalogStatements } from '@sb/db';
import { Queue } from 'bullmq';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { reindexRun, requestStoreReindex } from './modules/search/infrastructure/search-jobs.ts';
import { producerQueueOptions } from './runtime/queue/job.ts';

const UNCACHED_P95_MS = 200;
const INSTANT_SEARCH_P95_MS = 100;
const CACHED_P95_MS = 50;
const RUNS = 40;
const WARM_UP = 5;

const { database } = inject('testServices');

let harness: Harness;
let merchant: Merchant;
let key: string;

/** The active products of the large catalog: all but a fifth. */
const ACTIVE = 8_000;

const read = (path: string, headers: Record<string, string> = {}) =>
  harness.call('GET', `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: key, ...headers },
  });

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('large-shop');
  const created = await harness.call(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/publishable-keys`,
    { cookie: merchant.cookie, body: { name: 'Load' } },
  );
  key = String(created.body.key);

  const system = new Pool({ connectionString: database.system });
  const owner = new Pool({ connectionString: database.migrator });
  const queue = new Queue('search-index', producerQueueOptions(harness.env, 'sb-test-storefront'));
  try {
    const dialect = new PgDialect();
    for (const statement of [
      ...largeCatalogStatements(merchant.storeUuid),
      largeCatalogLevelsStatement(merchant.storeUuid),
    ]) {
      const query = dialect.sqlToQuery(statement);
      await system.query(query.sql, query.params);
    }
    for (const [handle, sortOrder] of [
      ['everything', 'created_desc'],
      ['by-hand', 'manual'],
    ]) {
      await system.query(
        `with made as (
           insert into tenant.collections (store_id, title, handle, kind, sort_order, published_at,
             created_at, updated_at)
           values ($1, $2::text, $2::citext, 'manual', $3, now(), now(), now()) returning id)
         insert into tenant.collection_products (store_id, collection_id, product_id, source,
           position, created_at)
         select $1, made.id, p.id, 'manual', row_number() over (order by p.title), now()
           from made, tenant.products p where p.store_id = $1`,
        [merchant.storeUuid, handle, sortOrder],
      );
    }
    // Statistics, as autovacuum keeps them: only the tables' owner may gather them.
    await owner.query(
      `analyze tenant.products, tenant.product_variants, tenant.product_options,
         tenant.product_media, tenant.inventory_levels, tenant.collections,
         tenant.collection_products`,
    );
    await requestStoreReindex(queue, merchant.storeUuid, reindexRun(systemClock.now()));
    const until = performance.now() + 120_000;
    for (;;) {
      await harness.resetRateLimits();
      const { body } = await read('/collections/by-hand/products?facets=true&limit=1');
      const facets = body.facets as { vendors: { count: number }[] } | null;
      const indexed = facets?.vendors.reduce((sum, { count }) => sum + count, 0);
      if (indexed === ACTIVE) break;
      if (performance.now() > until) throw new Error(`Only ${String(indexed)} products indexed`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    await queue.close();
    await Promise.all([system.end(), owner.end()]);
  }
}, 240_000);

afterAll(async () => {
  await harness.close();
});

beforeEach(async () => {
  await harness.resetRateLimits();
});

/** The milliseconds at the 95th percentile of `samples`. */
function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Number.NaN;
}

async function timed(
  path: string,
  status: number,
  headers: Record<string, string> = {},
): Promise<number> {
  const samples: number[] = [];
  for (let run = -WARM_UP; run < RUNS; run += 1) {
    const started = performance.now();
    const reply = await read(path, headers);
    const elapsed = performance.now() - started;
    expect(reply.status, reply.text).toBe(status);
    if (run >= 0) samples.push(elapsed);
  }
  return p95(samples);
}

const READS = [
  ['the store', '/store'],
  ['the theme', '/theme'],
  ['a template', '/theme/templates/index'],
  ['a product with six variants', '/products/wool-scarf-8'],
  ['its recommendations', '/products/wool-scarf-8/recommendations?limit=8'],
  ['the newest products', '/products?limit=48'],
  ['a collection', '/collections/everything'],
  ['the collections', '/collections'],
  ['a collection’s products', '/collections/everything/products?limit=48'],
  ['a collection by price', '/collections/everything/products?limit=48&sort=price'],
  ['a collection by title', '/collections/everything/products?limit=48&sort=title'],
  ['a collection by hand', '/collections/by-hand/products?limit=48'],
  ['a collection with facets', '/collections/everything/products?limit=48&facets=true'],
  [
    'a filtered collection with facets',
    '/collections/everything/products?limit=48&facets=true&vendor=Acme&available=false&price[lt]=5000',
  ],
  [
    'a filtered collection by hand',
    '/collections/by-hand/products?limit=48&facets=true&tag=summer',
  ],
  [
    'a collection filtered by options',
    '/collections/everything/products?limit=48&facets=true&option=Size%3AM&option=Color%3ABlack',
  ],
  [
    'a search with facets and filters',
    '/search?q=wool&limit=48&facets=true&vendor=Acme&tag=winter',
  ],
  ['a search by price', '/search?q=lamp&limit=48&sort=price'],
] as const;

/** What a shopper types, letter by letter, and what one finds (NFR-PERF-07). */
const INSTANT_SEARCHES = [
  ['a first word', '/search/suggest?q=wo'],
  ['a word and a half', '/search/suggest?q=wool%20sc'],
  ['a mistyped word', '/search/suggest?q=ceramc%20mgu'],
  ['ten of each', '/search/suggest?q=oak&limit=10'],
  ['a page of results', '/search?q=linen%20shirt&limit=24'],
  ['results by relevance with a typo', '/search?q=candel&limit=24'],
] as const;

describe('the Storefront API on 10,000 products (NFR-PERF-03)', () => {
  it.for(READS)('reads %s within the budget', async ([name, path], { annotate }) => {
    const millis = await timed(path, 200);
    await annotate(`p95 ${millis.toFixed(1)} ms`);
    process.stdout.write(`storefront p95: ${name} ${millis.toFixed(1)} ms\n`);
    expect(millis).toBeLessThanOrEqual(UNCACHED_P95_MS);
  });

  it.for(INSTANT_SEARCHES)(
    'searches %s within the budget of instant search (NFR-PERF-07)',
    async ([name, path], { annotate }) => {
      const millis = await timed(path, 200);
      await annotate(`p95 ${millis.toFixed(1)} ms`);
      process.stdout.write(`storefront p95: instant search, ${name} ${millis.toFixed(1)} ms\n`);
      expect(millis).toBeLessThanOrEqual(INSTANT_SEARCH_P95_MS);
    },
  );

  it('answers what the caller already has within the budget of cached reads', async () => {
    const { headers } = await read('/products/wool-scarf-8');
    const etag = headers.get('etag') ?? '';

    const millis = await timed('/products/wool-scarf-8', 304, { 'if-none-match': etag });

    process.stdout.write(`storefront p95: an unchanged product ${millis.toFixed(1)} ms\n`);
    expect(millis).toBeLessThanOrEqual(CACHED_P95_MS);
  });
});
