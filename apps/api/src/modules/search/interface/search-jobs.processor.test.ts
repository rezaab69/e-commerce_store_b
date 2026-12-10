import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import type { TenantUnits } from '../../../runtime/queue/tenant-job.ts';
import type { JobContext } from '../../../runtime/queue/worker-host.ts';
import type { ProductIndexing } from '../application/indexing.ts';
import {
  SearchCheckProcessor,
  SearchConsistencyScheduleProcessor,
  SearchReindexAllProcessor,
  SearchReindexBuildProcessor,
  SearchReindexStoreProcessor,
  SearchSyncProcessor,
} from './search-jobs.processor.ts';

const ids = createUuidV7Generator();
const [STORE, NEXT_STORE, PRODUCT] = [ids.next(), ids.next(), ids.next()];

interface Added {
  readonly name: string;
  readonly data: unknown;
  readonly jobId: string | undefined;
}

function recordingQueue(): JobQueue & { readonly added: Added[] } {
  const added: Added[] = [];
  return {
    name: 'search-index',
    added,
    add: (name, data, options) => {
      added.push({ name, data, jobId: options?.jobId });
      return Promise.resolve({ id: options?.jobId ?? String(added.length) });
    },
  };
}

const units: TenantUnits = {
  context: { storeId: STORE, actor: { kind: 'system', task: 'test' } },
  run: (_context, fn) => fn(),
};

const job: JobContext = {
  jobId: 'job-1',
  attempt: 1,
  deferrals: 0,
  retryLater: () => Promise.reject(new Error('not deferred')),
};

/** Verified boundary: each processor calls only the methods its test gives. */
function indexing(methods: Partial<Record<keyof ProductIndexing, unknown>>): ProductIndexing {
  return methods as unknown as ProductIndexing;
}

function directory(stores: readonly Uuid[]) {
  return {
    storeIdsAfter: (after: Uuid | null, limit: number) =>
      Promise.resolve(stores.filter((id) => after === null || id > after).slice(0, limit)),
  };
}

describe('the sync job (P2.5.3)', () => {
  it('asks for another sync while changes remain', async () => {
    const requests: Uuid[] = [];
    const outcomes = [
      { indexed: 1, removed: 0, more: true },
      { indexed: 1, removed: 0, more: false },
    ];
    const processor = new SearchSyncProcessor(
      indexing({ sync: () => Promise.resolve(outcomes.shift()) }),
      {
        request: (storeId) => {
          requests.push(storeId);
          return Promise.resolve();
        },
      },
      units,
    );
    await processor.process({ storeId: STORE, data: {} }, job);
    await processor.process({ storeId: STORE, data: {} }, job);
    expect(requests).toEqual([STORE]);
  });
});

describe('a store’s reindex (P2.5.4)', () => {
  it('chains its pages, then its prune, each with an identifier of its own', async () => {
    const queue = recordingQueue();
    const pages = [
      { next: PRODUCT, written: 500 },
      { next: null, written: 3 },
    ];
    const processor = new SearchReindexStoreProcessor(
      indexing({
        reindexStorePage: () => Promise.resolve(pages.shift()),
        pruneStore: () => Promise.resolve(2),
      }),
      queue,
      units,
    );
    const run = 'r1';
    expect(
      await processor.process({ storeId: STORE, data: { run, phase: 'write', after: null } }, job),
    ).toEqual({ written: 500 });
    expect(
      await processor.process(
        { storeId: STORE, data: { run, phase: 'write', after: PRODUCT } },
        job,
      ),
    ).toEqual({ written: 3 });
    expect(
      await processor.process({ storeId: STORE, data: { run, phase: 'prune', after: null } }, job),
    ).toEqual({ pruned: 2 });
    expect(queue.added).toEqual([
      {
        name: 'search-index.reindex_store',
        data: { storeId: STORE, data: { run, phase: 'write', after: PRODUCT } },
        jobId: `search-reindex-r1-${STORE}-${PRODUCT}`,
      },
      {
        name: 'search-index.reindex_store',
        data: { storeId: STORE, data: { run, phase: 'prune', after: null } },
        jobId: `search-reindex-r1-${STORE}-prune`,
      },
    ]);
  });
});

describe('a reindex of every store (P2.5.4)', () => {
  it('builds each store in turn, page by page, then swaps', async () => {
    const queue = recordingQueue();
    const calls: string[] = [];
    const pages = [
      { next: PRODUCT, written: 500 },
      { next: null, written: 1 },
      { next: null, written: 0 },
    ];
    const deps = indexing({
      productIndex: 'sb_products',
      beginFullReindex: (run: string) => {
        calls.push(`begin ${run}`);
        return Promise.resolve(`sb_products_${run}`);
      },
      finishFullReindex: (built: string) => {
        calls.push(`finish ${built}`);
        return Promise.resolve(true);
      },
      fullReindexPage: () => Promise.resolve(pages.shift()),
    });
    const stores = directory([STORE, NEXT_STORE]);
    const all = new SearchReindexAllProcessor(deps, stores, queue);
    const build = new SearchReindexBuildProcessor(deps, stores, queue, units);
    const built = 'sb_products_r2';

    expect(await all.process({ run: 'r2', phase: 'begin' }, job)).toEqual({ built });
    await build.process({ storeId: STORE, data: { run: 'r2', built, after: null } }, job);
    await build.process({ storeId: STORE, data: { run: 'r2', built, after: PRODUCT } }, job);
    await build.process({ storeId: NEXT_STORE, data: { run: 'r2', built, after: null } }, job);
    expect(await all.process({ run: 'r2', phase: 'finish' }, job)).toEqual({
      built,
      swapped: true,
    });

    expect(calls).toEqual(['begin r2', `finish ${built}`]);
    expect(queue.added.map(({ name, data, jobId }) => [name, data, jobId])).toEqual([
      [
        'search-index.reindex_build',
        { storeId: STORE, data: { run: 'r2', built, after: null } },
        `search-reindex-all-r2-${STORE}-start`,
      ],
      [
        'search-index.reindex_build',
        { storeId: STORE, data: { run: 'r2', built, after: PRODUCT } },
        `search-reindex-all-r2-${STORE}-${PRODUCT}`,
      ],
      [
        'search-index.reindex_build',
        { storeId: NEXT_STORE, data: { run: 'r2', built, after: null } },
        `search-reindex-all-r2-${NEXT_STORE}-start`,
      ],
      ['search-index.reindex_all', { run: 'r2', phase: 'finish' }, 'search-reindex-all-r2-finish'],
    ]);
  });

  it('does not start while another runs, and ends a chain that lost its flag', async () => {
    const queue = recordingQueue();
    const deps = indexing({
      beginFullReindex: () => Promise.resolve(null),
      fullReindexPage: () => Promise.resolve(null),
    });
    const all = new SearchReindexAllProcessor(deps, directory([STORE]), queue);
    const build = new SearchReindexBuildProcessor(deps, directory([STORE]), queue, units);
    expect(await all.process({ run: 'r4', phase: 'begin' }, job)).toEqual({ built: null });
    expect(
      await build.process({ storeId: STORE, data: { run: 'r4', built: 'x', after: null } }, job),
    ).toEqual({ written: 0, abandoned: true });
    expect(queue.added).toEqual([]);
  });

  it('swaps at once when there is no store', async () => {
    const queue = recordingQueue();
    const all = new SearchReindexAllProcessor(
      indexing({ beginFullReindex: () => Promise.resolve('sb_products_r3') }),
      directory([]),
      queue,
    );
    await all.process({ run: 'r3', phase: 'begin' }, job);
    expect(queue.added.map(({ jobId }) => jobId)).toEqual(['search-reindex-all-r3-finish']);
  });
});

describe('the consistency check (P2.5.5)', () => {
  function counter() {
    const added: [number, unknown][] = [];
    return {
      added,
      add: (value: number, attributes?: unknown) => {
        added.push([value, attributes]);
      },
    };
  }

  it('counts each outcome, and reindexes a store that drifted', async () => {
    const queue = recordingQueue();
    const [checks, drifted] = [counter(), counter()];
    const warnings: unknown[] = [];
    const results = [
      { outcome: 'consistent', database: 2, index: 2 },
      { outcome: 'drift', database: 2, index: 5 },
    ];
    const processor = new SearchCheckProcessor(
      indexing({ check: () => Promise.resolve(results.shift()) }),
      queue,
      manualClock(new Date('2026-12-09T10:35:00.000Z')),
      { warn: (object: unknown) => warnings.push(object) } as never,
      units,
      { checks, drifted },
    );
    await processor.process({ storeId: STORE, data: {} }, job);
    await processor.process({ storeId: STORE, data: {} }, job);

    expect(checks.added).toEqual([
      [1, { outcome: 'consistent' }],
      [1, { outcome: 'drift' }],
    ]);
    expect(drifted.added).toEqual([[3, undefined]]);
    expect(warnings).toHaveLength(1);
    expect(queue.added).toHaveLength(1);
    const [reindex] = queue.added;
    expect(reindex).toMatchObject({
      name: 'search-index.reindex_store',
      data: { storeId: STORE, data: { phase: 'write', after: null } },
    });
    expect(reindex?.jobId).toMatch(new RegExp(`^search-reindex-[a-z0-9]+-${STORE}-start$`, 'u'));
  });

  it('is scheduled hourly, one check per store and hour', async () => {
    const queue = recordingQueue();
    const stores = Array.from({ length: 501 }, () => ids.next());
    const processor = new SearchConsistencyScheduleProcessor(
      directory(stores),
      queue,
      manualClock(new Date('2026-12-09T10:35:00.000Z')),
    );
    expect(processor.job.schedule).toBe('35 * * * *');
    expect(await processor.process({}, job)).toEqual({ stores: 501 });
    expect(queue.added).toHaveLength(501);
    expect(queue.added[0]).toEqual({
      name: 'search-index.check',
      data: { storeId: stores[0], data: {} },
      jobId: `search-check-${String(stores[0])}-2026-12-09-10`,
    });
  });
});
