// The worker side of the bulk module (system architecture §10.2): running imports and exports,
// each store's nightly cleanup, and the nightly job that starts one cleanup per store. They call
// object storage and the network, so they are stepped jobs: each database step is a unit of work
// of its own, and no transaction waits on the network.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, Uuid } from '@sb/core';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import type { BulkCleanupResult } from '../application/cleanup.ts';
import type { RunOutcome } from '../application/run.ts';
import type { BulkUseCases } from '../application/use-cases.ts';
import { BULK_QUEUE, BULK_USE_CASES } from '../bulk.tokens.ts';
import { bulkCleanupJob, bulkCleanupScheduleJob, bulkRunJob } from '../infrastructure/bulk-jobs.ts';

@Injectable()
export class BulkRunProcessor extends SteppedTenantJobProcessor<typeof bulkRunJob.data> {
  readonly job = bulkRunJob;
  readonly #useCases: BulkUseCases;

  constructor(
    @Inject(BULK_USE_CASES) useCases: BulkUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#useCases = useCases;
  }

  protected async processSteps(
    data: z.output<typeof bulkRunJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<{ readonly outcome: RunOutcome }> {
    // Verified boundary: the job's schema requires a UUID.
    const outcome = await this.#useCases.runBulkJob.execute(
      store.storeId,
      data.jobId as Uuid,
      inStore,
    );
    return { outcome };
  }
}

@Injectable()
export class BulkCleanupProcessor extends SteppedTenantJobProcessor<typeof bulkCleanupJob.data> {
  readonly job = bulkCleanupJob;
  readonly #useCases: BulkUseCases;

  constructor(
    @Inject(BULK_USE_CASES) useCases: BulkUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#useCases = useCases;
  }

  protected processSteps(
    _data: z.output<typeof bulkCleanupJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<BulkCleanupResult> {
    return this.#useCases.cleanUpBulkJobs.execute(store.storeId, inStore);
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class BulkCleanupScheduleProcessor implements JobProcessor<typeof bulkCleanupScheduleJob> {
  readonly job = bulkCleanupScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(BULK_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /**
   * One cleanup job per store; the job identifier is the store and the day, so a retry of this
   * job enqueues nothing twice.
   */
  async process(
    _payload: unknown,
    context: { readonly jobId: string },
  ): Promise<{ stores: number }> {
    const day = this.#clock.now().toISOString().slice(0, 10);
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          this.#queue,
          {
            context: { storeId, actor: { kind: 'job', job: this.job.name, jobId: context.jobId } },
          },
          bulkCleanupJob,
          {},
          { jobId: `bulk-cleanup-${storeId}-${day}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
