// Removing a store's old records of consent (P6.5.1; security §9), in the worker: in batches, each in
// a unit of work of its own.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import { CONSENT_CLEANUP_BATCH, ConsentRecords } from '../application/consent.ts';
import { consentCleanupJob } from '../infrastructure/analytics-jobs.ts';

/** Batches per job: a store with more finishes the next night. */
const MAX_BATCHES = 100;

@Injectable()
export class ConsentCleanupProcessor extends SteppedTenantJobProcessor<
  typeof consentCleanupJob.data
> {
  readonly job = consentCleanupJob;
  readonly #consent: Pick<ConsentRecords, 'cleanUp'>;

  constructor(
    @Inject(ConsentRecords) consent: Pick<ConsentRecords, 'cleanUp'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#consent = consent;
  }

  protected async processSteps(
    _data: z.output<typeof consentCleanupJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly deleted: number }> {
    let deleted = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const count = await inStore(() => this.#consent.cleanUp());
      deleted += count;
      if (count < CONSENT_CLEANUP_BATCH) break;
    }
    return { deleted };
  }
}
