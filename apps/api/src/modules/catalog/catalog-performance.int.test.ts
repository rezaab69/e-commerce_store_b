// The product list on the large store (P2.2.6, P2-WP2 Verify): 10,000 products generated as the
// seed's large store has them, then every filter, search and sort of the list through the API,
// timed against NFR-PERF-04 (reads ≤ 300 ms at the 95th percentile), and the plans of its sorted
// walks checked for their indexes, as the runtime role under row-level security. The numbers
// are a regression gate on a developer machine or CI runner, not a production benchmark.
import { setTimeout as sleep } from 'node:timers/promises';

import { largeCatalogStatements, LARGE_CATALOG_SIZE, STORE_SETTING } from '@sb/db';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

/** NFR-PERF-04: reads within 300 ms at the 95th percentile. */
const P95_BUDGET_MS = 300;
const RUNS = 30;
/** The Admin API allows 20 requests a second per session: the calls keep to it. */
const PACE_MS = 55;

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let runtime: Pool;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  runtime = new Pool({ connectionString: database.runtime });
  merchant = await harness.merchantWithStore('large-store');
  const dialect = new PgDialect();
  for (const statement of largeCatalogStatements(merchant.storeUuid)) {
    const query = dialect.sqlToQuery(statement);
    await system.query(query.sql, query.params);
  }
  // Statistics, as autovacuum keeps them: only the tables' owner may gather them.
  const owner = new Pool({ connectionString: database.migrator });
  try {
    await owner.query(
      'analyze tenant.products, tenant.product_variants, tenant.product_options, tenant.product_media',
    );
  } finally {
    await owner.end();
  }
}, 120_000);

afterAll(async () => {
  await harness.close();
  await Promise.all([system.end(), runtime.end()]);
});

/** The milliseconds at the 95th percentile of `samples`. */
function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Number.NaN;
}

/** `RUNS` timed calls of the list with `query`, after a warm-up; their 95th percentile. */
async function timed(query: string): Promise<number> {
  const url = `/admin/v1/stores/${merchant.storeId}/products?${query}`;
  const samples: number[] = [];
  for (let run = -3; run < RUNS; run += 1) {
    const started = performance.now();
    const reply = await harness.call('GET', url, { cookie: merchant.cookie });
    const elapsed = performance.now() - started;
    expect(reply.status, reply.text).toBe(200);
    if (run >= 0) samples.push(elapsed);
    await sleep(Math.max(0, PACE_MS - elapsed));
  }
  return p95(samples);
}

/** The plan of `sql` as the runtime role in the store, as text. */
async function plan(sql: string, params: unknown[]): Promise<string> {
  const client: PoolClient = await runtime.connect();
  try {
    await client.query('begin');
    await client.query('select set_config($1, $2, true)', [STORE_SETTING, merchant.storeUuid]);
    const { rows } = await client.query<{ 'QUERY PLAN': string }>(`explain ${sql}`, params);
    return rows.map((row) => row['QUERY PLAN']).join('\n');
  } finally {
    await client.query('rollback');
    client.release();
  }
}

describe('the product list on 10,000 products (NFR-PERF-04)', () => {
  it('has the large catalog', async () => {
    const { rows } = await system.query<{ count: number }>(
      'select count(*)::int as count from tenant.products where store_id = $1',
      [merchant.storeUuid],
    );
    expect(rows[0]?.count).toBe(LARGE_CATALOG_SIZE);
  });

  it.for([
    ['the newest changes first', 'limit=50'],
    ['by title', 'limit=50&sort=title'],
    ['oldest first, second page', 'limit=50&sort=createdAt&page=2'],
    ['searching titles', 'limit=50&q=linen'],
    ['searching a SKU', 'limit=50&q=LG-4321'],
    ['by tag', 'limit=50&tag=summer'],
    ['by status and vendor', 'limit=50&status=active&vendor=acme'],
    ['by product type', 'limit=50&productType=lamp'],
    ['with variants and media', 'limit=50&expand=variants,media'],
    ['a search that finds nothing', 'limit=50&q=nothing-like-this'],
  ] as const)('lists %s within the budget', async ([, query], { annotate }) => {
    let resolved: string = query;
    if (query.includes('page=2')) {
      // The second page: the cursor of the first.
      const first = await harness.call(
        'GET',
        `/admin/v1/stores/${merchant.storeId}/products?limit=50&sort=createdAt`,
        { cookie: merchant.cookie },
      );
      const cursor = (first.body.page as { nextCursor: string }).nextCursor;
      resolved = `limit=50&sort=createdAt&cursor=${encodeURIComponent(cursor)}`;
    }
    const millis = await timed(resolved);
    await annotate(`p95 ${millis.toFixed(1)} ms`);
    expect(millis).toBeLessThanOrEqual(P95_BUDGET_MS);
  });

  it('reads pages through the sort index, not the whole table', async () => {
    const live = 'store_id = $1 and deleted_at is null';
    const sorted = await plan(
      `select id from tenant.products where ${live} order by updated_at desc, id desc limit 51`,
      [merchant.storeUuid],
    );
    expect(sorted).toContain('products_store_id_updated_at_id_idx');

    const byTitle = await plan(
      `select id from tenant.products where ${live} and (title, id) > ($2, $3)
       order by title, id limit 51`,
      [merchant.storeUuid, 'Linen', '00000000-0000-0000-0000-000000000000'],
    );
    expect(byTitle).toContain('products_store_id_title_id_idx');

    for (const shape of [sorted, byTitle]) expect(shape).not.toContain('Seq Scan on products');
    // Search, tags, vendor and type are filters on that walk, not index conditions: under forced
    // row-level security `ILIKE`, `@>` and `lower()` are not leakproof (data model §1.5). They read
    // at most the store's products, which the timings above hold to the budget.
  });
});
