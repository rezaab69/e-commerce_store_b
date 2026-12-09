// The worker side of the search module (system architecture §10.2, §11): syncs, reindexes and the
// hourly consistency check. Each job is short: work that spans many products or stores is a chain
// of jobs, each enqueueing the next with an identifier of its own, so that a retry enqueues
// nothing twice and syncs run between the links.
import { Inject, Injectable } from '@nestjs/common';
import { type Counter, metrics } from '@opentelemetry/api';
import type { Clock, Uuid } from '@sb/core';
import type { Logger } from 'pino';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
  type TenantUnits,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobContext, JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CLOCK, LOGGER } from '../../../runtime/tokens.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import type { CheckResult, ProductIndexing, SyncOutcome } from '../application/indexing.ts';
import type { SyncRequests } from '../application/ports.ts';
import {
  reindexRun,
  requestStoreReindex,
  searchCheckJob,
  searchConsistencyScheduleJob,
  searchReindexAllJob,
  searchReindexBuildJob,
  searchReindexStoreJob,
  searchSyncJob,
} from '../infrastructure/search-jobs.ts';
import { SEARCH_INDEXING, SEARCH_QUEUE, SEARCH_SYNCS } from '../search.tokens.ts';

interface Steps {
  readonly store: StoreContext;
  readonly inStore: StoreStep;
}
type Stores = Pick<StoreDirectory, 'storeIdsAfter'>;

type Units = TenantUnits;

function contextOf(storeId: Uuid, job: string, jobId: string): Pick<UnitOfWork, 'context'> {
  return { context: { storeId, actor: { kind: 'job', job, jobId } } };
}

@Injectable()
export class SearchSyncProcessor extends SteppedTenantJobProcessor<typeof searchSyncJob.data> {
  readonly job = searchSyncJob;
  readonly #indexing: Pick<ProductIndexing, 'sync'>;
  readonly #syncs: SyncRequests;

  constructor(
    @Inject(SEARCH_INDEXING) indexing: Pick<ProductIndexing, 'sync'>,
    @Inject(SEARCH_SYNCS) syncs: SyncRequests,
    @Inject(UnitOfWork) units: Units,
  ) {
    super(units);
    this.#indexing = indexing;
    this.#syncs = syncs;
  }

  protected async processSteps(_data: unknown, { store, inStore }: Steps): Promise<SyncOutcome> {
    const outcome = await this.#indexing.sync(store.storeId, inStore);
    // Changes remain after its passes: the store goes on later, after the other stores' jobs.
    if (outcome.more) await this.#syncs.request(store.storeId);
    return outcome;
  }
}

@Injectable()
export class SearchReindexStoreProcessor extends SteppedTenantJobProcessor<
  typeof searchReindexStoreJob.data
> {
  readonly job = searchReindexStoreJob;
  readonly #indexing: Pick<ProductIndexing, 'reindexStorePage' | 'pruneStore'>;
  readonly #queue: JobQueue;

  constructor(
    @Inject(SEARCH_INDEXING) indexing: Pick<ProductIndexing, 'reindexStorePage' | 'pruneStore'>,
    @Inject(SEARCH_QUEUE) queue: JobQueue,
    @Inject(UnitOfWork) units: Units,
  ) {
    super(units);
    this.#indexing = indexing;
    this.#queue = queue;
  }

  protected async processSteps(
    data: z.output<typeof searchReindexStoreJob.data>,
    { store, inStore }: Steps,
    context: JobContext,
  ): Promise<{ readonly written?: number; readonly pruned?: number }> {
    const { storeId } = store;
    if (data.phase === 'prune') {
      return { pruned: await this.#indexing.pruneStore(storeId, inStore) };
    }
    // Verified boundary: the job's schema requires a UUID or null.
    const page = await this.#indexing.reindexStorePage(storeId, data.after as Uuid | null, inStore);
    const units = contextOf(storeId, this.job.name, context.jobId);
    await enqueueTenantJob(
      this.#queue,
      units,
      searchReindexStoreJob,
      page.next === null
        ? { run: data.run, phase: 'prune', after: null }
        : { run: data.run, phase: 'write', after: page.next },
      { jobId: `search-reindex-${data.run}-${storeId}-${page.next ?? 'prune'}` },
    );
    return { written: page.written };
  }
}

/** The first store after `after`, or null after the last. */
async function storeAfter(stores: Stores, after: Uuid | null): Promise<Uuid | null> {
  const [next] = await stores.storeIdsAfter(after, 1);
  return next ?? null;
}

@Injectable()
export class SearchReindexAllProcessor implements JobProcessor<typeof searchReindexAllJob> {
  readonly job = searchReindexAllJob;
  readonly #indexing: Pick<
    ProductIndexing,
    'beginFullReindex' | 'finishFullReindex' | 'productIndex'
  >;
  readonly #stores: Stores;
  readonly #queue: JobQueue;

  constructor(
    @Inject(SEARCH_INDEXING)
    indexing: Pick<ProductIndexing, 'beginFullReindex' | 'finishFullReindex' | 'productIndex'>,
    @Inject(StoreDirectory) stores: Stores,
    @Inject(SEARCH_QUEUE) queue: JobQueue,
  ) {
    this.#indexing = indexing;
    this.#stores = stores;
    this.#queue = queue;
  }

  async process(
    payload: z.output<typeof searchReindexAllJob.payload>,
    context: JobContext,
  ): Promise<{ readonly built: string | null; readonly swapped?: boolean }> {
    const { run } = payload;
    if (payload.phase === 'finish') {
      const built = `${this.#indexing.productIndex}_${run}`;
      return { built, swapped: await this.#indexing.finishFullReindex(built) };
    }
    const built = await this.#indexing.beginFullReindex(run);
    // Another reindex of every store is under way: this one does not start.
    if (built === null) return { built };
    const first = await storeAfter(this.#stores, null);
    await (first === null
      ? enqueueJob(
          this.#queue,
          searchReindexAllJob,
          { run, phase: 'finish' },
          { jobId: `search-reindex-all-${run}-finish` },
        )
      : enqueueTenantJob(
          this.#queue,
          contextOf(first, this.job.name, context.jobId),
          searchReindexBuildJob,
          { run, built, after: null },
          { jobId: `search-reindex-all-${run}-${first}-start` },
        ));
    return { built };
  }
}

@Injectable()
export class SearchReindexBuildProcessor extends SteppedTenantJobProcessor<
  typeof searchReindexBuildJob.data
> {
  readonly job = searchReindexBuildJob;
  readonly #indexing: Pick<ProductIndexing, 'fullReindexPage'>;
  readonly #stores: Stores;
  readonly #queue: JobQueue;

  constructor(
    @Inject(SEARCH_INDEXING) indexing: Pick<ProductIndexing, 'fullReindexPage'>,
    @Inject(StoreDirectory) stores: Stores,
    @Inject(SEARCH_QUEUE) queue: JobQueue,
    @Inject(UnitOfWork) units: Units,
  ) {
    super(units);
    this.#indexing = indexing;
    this.#stores = stores;
    this.#queue = queue;
  }

  protected async processSteps(
    data: z.output<typeof searchReindexBuildJob.data>,
    { store, inStore }: Steps,
    context: JobContext,
  ): Promise<{ readonly written: number; readonly abandoned?: true }> {
    const { run, built } = data;
    const { storeId } = store;
    // Verified boundary: the job's schema requires a UUID or null.
    const page = await this.#indexing.fullReindexPage(
      storeId,
      built,
      data.after as Uuid | null,
      inStore,
    );
    if (page === null) return { written: 0, abandoned: true };
    if (page.next !== null) {
      await enqueueTenantJob(
        this.#queue,
        contextOf(storeId, this.job.name, context.jobId),
        searchReindexBuildJob,
        { run, built, after: page.next },
        { jobId: `search-reindex-all-${run}-${storeId}-${page.next}` },
      );
      return { written: page.written };
    }
    const next = await storeAfter(this.#stores, storeId);
    await (next === null
      ? enqueueJob(
          this.#queue,
          searchReindexAllJob,
          { run, phase: 'finish' },
          { jobId: `search-reindex-all-${run}-finish` },
        )
      : enqueueTenantJob(
          this.#queue,
          contextOf(next, this.job.name, context.jobId),
          searchReindexBuildJob,
          { run, built, after: null },
          { jobId: `search-reindex-all-${run}-${next}-start` },
        ));
    return { written: page.written };
  }
}

/** The consistency check's metrics (P2.5.5; infrastructure §8). */
export interface ConsistencyMetrics {
  readonly checks: Pick<Counter, 'add'>;
  readonly drifted: Pick<Counter, 'add'>;
}

function consistencyMetrics(): ConsistencyMetrics {
  const meter = metrics.getMeter('@sb/api');
  return {
    checks: meter.createCounter('sb.search.consistency.checks', {
      description: 'Stores whose search documents were compared with the database, by outcome',
    }),
    drifted: meter.createCounter('sb.search.consistency.drifted_documents', {
      description: 'Difference between live products and search documents of drifted stores',
    }),
  };
}

@Injectable()
export class SearchCheckProcessor extends SteppedTenantJobProcessor<typeof searchCheckJob.data> {
  readonly job = searchCheckJob;
  readonly #indexing: Pick<ProductIndexing, 'check'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;
  readonly #logger: Pick<Logger, 'warn'>;
  readonly #metrics: ConsistencyMetrics;

  constructor(
    @Inject(SEARCH_INDEXING) indexing: Pick<ProductIndexing, 'check'>,
    @Inject(SEARCH_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Pick<Logger, 'warn'>,
    @Inject(UnitOfWork) units: Units,
    metricsOf: ConsistencyMetrics = consistencyMetrics(),
  ) {
    super(units);
    this.#indexing = indexing;
    this.#queue = queue;
    this.#clock = clock;
    this.#logger = logger;
    this.#metrics = metricsOf;
  }

  protected async processSteps(_data: unknown, { store, inStore }: Steps): Promise<CheckResult> {
    const result = await this.#indexing.check(store.storeId, inStore);
    this.#metrics.checks.add(1, { outcome: result.outcome });
    if (result.outcome === 'drift') {
      this.#metrics.drifted.add(Math.abs(result.database - result.index));
      this.#logger.warn(
        { event: 'search.drift', storeId: store.storeId, ...result },
        'The search index has drifted from the database; the store is reindexed',
      );
      await requestStoreReindex(this.#queue, store.storeId, reindexRun(this.#clock.now()));
    }
    return result;
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class SearchConsistencyScheduleProcessor implements JobProcessor<
  typeof searchConsistencyScheduleJob
> {
  readonly job = searchConsistencyScheduleJob;
  readonly #stores: Stores;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Stores,
    @Inject(SEARCH_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One check per store; the identifier is the store and the hour, so a retry adds none twice. */
  async process(_payload: unknown, context: JobContext): Promise<{ readonly stores: number }> {
    const hour = this.#clock.now().toISOString().slice(0, 13).replace('T', '-');
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          this.#queue,
          contextOf(storeId, this.job.name, context.jobId),
          searchCheckJob,
          {},
          { jobId: `search-check-${storeId}-${hour}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
