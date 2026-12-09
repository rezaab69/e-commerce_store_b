// The search module's jobs (system architecture §10.2, the `search-index` queue). The queue runs
// one job at a time across the platform, so that index writes never overtake each other. Long work
// is a chain of short jobs, each enqueueing the next, so that syncs go between them. Free of
// framework decorators: the platform CLI enqueues reindexes with these definitions.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import { defineJob, enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { ReindexTarget, SyncRequests } from '../application/ports.ts';

/** A reindex's name: letters and digits, also part of the index it builds. */
const RUN = z.string().regex(/^[a-z0-9]{1,32}$/u);

/** One store's queued changes (P2.5.3). */
export const searchSyncJob = defineTenantJob({
  queue: 'search-index',
  name: 'search-index.sync',
  data: z.object({}),
});

/** One page of a store's reindex in place, or its prune at the end (P2.5.4). */
export const searchReindexStoreJob = defineTenantJob({
  queue: 'search-index',
  name: 'search-index.reindex_store',
  data: z.object({
    run: RUN,
    phase: z.enum(['write', 'prune']),
    after: z.uuid().nullable(),
  }),
});

/** The start or the end of a reindex of every store into a new index (P2.5.4). */
export const searchReindexAllJob = defineJob({
  queue: 'search-index',
  name: 'search-index.reindex_all',
  payload: z.object({
    run: RUN,
    phase: z.enum(['begin', 'finish']),
  }),
});

/** One page of one store into the index a reindex of every store is building. */
export const searchReindexBuildJob = defineTenantJob({
  queue: 'search-index',
  name: 'search-index.reindex_build',
  data: z.object({
    run: RUN,
    built: z.string().min(1),
    after: z.uuid().nullable(),
  }),
});

/** One store's consistency check (P2.5.5). */
export const searchCheckJob = defineTenantJob({
  queue: 'search-index',
  name: 'search-index.check',
  data: z.object({}),
});

/** Every hour, a consistency check of each store. */
export const searchConsistencyScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.search_consistency',
  payload: z.object({}),
  schedule: '35 * * * *',
});

/** How long a sync waits for more changes of its store; requests meanwhile are the same job. */
const SYNC_DELAY_MS = 250;

/**
 * A store's sync, a moment from now. Requests while it waits are one job; a request while it runs
 * is kept as one more, which BullMQ adds when it ends (`keepLastIfActive`), so no change is left
 * behind by a sync that had already read the queue.
 */
export class QueuedSyncRequests implements SyncRequests {
  readonly #queue: JobQueue;

  constructor(queue: JobQueue) {
    this.#queue = queue;
  }

  async request(storeId: Uuid): Promise<void> {
    await enqueueJob(
      this.#queue,
      searchSyncJob,
      { storeId, data: {} },
      {
        delay: SYNC_DELAY_MS,
        deduplication: { id: `search-sync-${storeId}`, keepLastIfActive: true },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3_600 },
      },
    );
  }
}

/** What a reindex enqueues: the start of a store's, or of every store's. */
export async function requestStoreReindex(
  queue: JobQueue,
  storeId: Uuid,
  run: string,
): Promise<string> {
  return enqueueJob(
    queue,
    searchReindexStoreJob,
    { storeId, data: { run, phase: 'write', after: null } },
    { jobId: `search-reindex-${run}-${storeId}-start` },
  );
}

export async function requestFullReindex(queue: JobQueue, run: string): Promise<string> {
  return enqueueJob(
    queue,
    searchReindexAllJob,
    { run, phase: 'begin' },
    { jobId: `search-reindex-all-${run}-begin` },
  );
}

/** A reindex's name from its start time: unique per millisecond, sortable. */
export function reindexRun(at: Date): string {
  return at.getTime().toString(36);
}

/** How long the flag of a full reindex outlives its last page. */
const TARGET_TTL_SECONDS = 3_600;

interface FlagStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(key: string): Promise<number>;
}

/**
 * The index a full reindex is building, in Valkey: every process's syncs read it. It expires an
 * hour after the last page, so that a reindex that died stops being written to.
 */
export class ValkeyReindexTarget implements ReindexTarget {
  readonly #valkey: FlagStore;
  readonly #key: string;

  constructor(valkey: FlagStore, productIndex: string) {
    this.#valkey = valkey;
    this.#key = `search:${productIndex}:reindex-target`;
  }

  current(): Promise<string | null> {
    return this.#valkey.get(this.#key);
  }

  async set(index: string): Promise<void> {
    await this.#valkey.set(this.#key, index, 'EX', TARGET_TTL_SECONDS);
  }

  async clear(): Promise<void> {
    await this.#valkey.del(this.#key);
  }
}
