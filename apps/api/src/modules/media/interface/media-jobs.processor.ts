// The worker side of the media module (system architecture §10.2): inspection of uploaded files,
// each store's nightly cleanup, and the nightly job that starts one cleanup per store. Inspection
// and cleanup call object storage, so they are stepped jobs: each database step is a unit of work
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
import { StoreDirectory } from '../../tenancy/index.ts';
import type { CleanupResult } from '../application/cleanup.ts';
import type { InspectionOutcome } from '../application/inspection.ts';
import type { MediaUseCases } from '../application/use-cases.ts';
import {
  mediaCleanupJob,
  mediaCleanupScheduleJob,
  mediaInspectionJob,
} from '../infrastructure/media-jobs.ts';
import { MEDIA_QUEUE, MEDIA_USE_CASES } from '../media.tokens.ts';

@Injectable()
export class MediaInspectionProcessor extends SteppedTenantJobProcessor<
  typeof mediaInspectionJob.data
> {
  readonly job = mediaInspectionJob;
  readonly #useCases: MediaUseCases;

  constructor(
    @Inject(MEDIA_USE_CASES) useCases: MediaUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#useCases = useCases;
  }

  protected async processSteps(
    data: z.output<typeof mediaInspectionJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly outcome: InspectionOutcome }> {
    // Verified boundary: the job's schema requires a UUID.
    const outcome = await this.#useCases.inspectMedia.execute(data.mediaId as Uuid, inStore);
    return { outcome };
  }
}

@Injectable()
export class MediaCleanupProcessor extends SteppedTenantJobProcessor<typeof mediaCleanupJob.data> {
  readonly job = mediaCleanupJob;
  readonly #useCases: MediaUseCases;

  constructor(
    @Inject(MEDIA_USE_CASES) useCases: MediaUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#useCases = useCases;
  }

  protected processSteps(
    _data: z.output<typeof mediaCleanupJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<CleanupResult> {
    return this.#useCases.cleanUpMedia.execute(inStore);
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class MediaCleanupScheduleProcessor implements JobProcessor<typeof mediaCleanupScheduleJob> {
  readonly job = mediaCleanupScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(MEDIA_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /**
   * One cleanup job per store. A scheduled job has no store of its own, so it names each store
   * itself: the only producer that does. The job identifier is the store and the day, so a retry
   * of this job enqueues nothing twice.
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
          mediaCleanupJob,
          {},
          { jobId: `media-cleanup-${storeId}-${day}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
