import { createUuidV7Generator } from '@sb/core';
import type { JobsOptions } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  QueuedSyncRequests,
  reindexRun,
  requestFullReindex,
  requestStoreReindex,
  ValkeyReindexTarget,
} from './search-jobs.ts';

const STORE = createUuidV7Generator().next();

function recordingQueue() {
  const added: { name: string; data: unknown; options: JobsOptions | undefined }[] = [];
  return {
    name: 'search-index',
    added,
    add: (name: string, data: unknown, options?: JobsOptions) => {
      added.push({ name, data, options });
      return Promise.resolve({ id: options?.jobId ?? 'generated' });
    },
  };
}

describe('the search jobs’ producers', () => {
  it('ask for a store’s sync shortly, as one job while it waits and one more while it runs', async () => {
    const queue = recordingQueue();
    await new QueuedSyncRequests(queue).request(STORE);
    expect(queue.added).toHaveLength(1);
    expect(queue.added[0]).toMatchObject({
      name: 'search-index.sync',
      data: { storeId: STORE, data: {} },
      options: {
        delay: 250,
        deduplication: { id: `search-sync-${STORE}`, keepLastIfActive: true },
        removeOnComplete: true,
        attempts: 5,
      },
    });
  });

  it('start reindexes under identifiers of their run', async () => {
    const queue = recordingQueue();
    const run = reindexRun(new Date('2026-12-09T10:00:00.000Z'));
    expect(run).toMatch(/^[a-z0-9]+$/u);
    expect(await requestStoreReindex(queue, STORE, run)).toBe(
      `search-reindex-${run}-${STORE}-start`,
    );
    expect(await requestFullReindex(queue, run)).toBe(`search-reindex-all-${run}-begin`);
    expect(queue.added.map(({ name, data }) => [name, data])).toEqual([
      [
        'search-index.reindex_store',
        { storeId: STORE, data: { run, phase: 'write', after: null } },
      ],
      ['search-index.reindex_all', { run, phase: 'begin' }],
    ]);
  });
});

describe('the flag of a full reindex', () => {
  it('is kept in Valkey under the index’s name, with an expiry', async () => {
    const values = new Map<string, [string, number]>();
    const target = new ValkeyReindexTarget(
      {
        get: (key) => Promise.resolve(values.get(key)?.[0] ?? null),
        set: (key, value, _mode, seconds) => {
          values.set(key, [value, seconds]);
          return Promise.resolve('OK');
        },
        del: (key) => Promise.resolve(values.delete(key) ? 1 : 0),
      },
      'sb_products',
    );
    expect(await target.current()).toBeNull();
    await target.set('sb_products_r1');
    expect(values.get('search:sb_products:reindex-target')).toEqual(['sb_products_r1', 3_600]);
    expect(await target.current()).toBe('sb_products_r1');
    await target.clear();
    expect(await target.current()).toBeNull();
  });
});
