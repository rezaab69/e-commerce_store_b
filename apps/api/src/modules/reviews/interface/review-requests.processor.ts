// Asking the shoppers of a store for reviews (CAT-011), once a day; each batch is a unit of work of
// its own, with the events of the orders it asked, so that a job that runs twice asks nobody twice.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import type { TimePosition } from '../application/ports.ts';
import { Reviews } from '../application/reviews.ts';
import { requestReviewsJob } from '../infrastructure/review-jobs.ts';

/** Batches per job: the next day goes on with the rest. */
const MAX_BATCHES = 50;

@Injectable()
export class RequestReviewsProcessor extends SteppedTenantJobProcessor<
  typeof requestReviewsJob.data
> {
  readonly job = requestReviewsJob;
  readonly #reviews: Pick<Reviews, 'request'>;

  constructor(
    @Inject(Reviews) reviews: Pick<Reviews, 'request'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#reviews = reviews;
  }

  protected async processSteps(
    _data: z.output<typeof requestReviewsJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly requested: number }> {
    let requested = 0;
    let after: TimePosition | null = null;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const from: TimePosition | null = after;
      const outcome: Awaited<ReturnType<Reviews['request']>> = await inStore(() =>
        this.#reviews.request(from),
      );
      requested += outcome.requested;
      after = outcome.next;
      if (after === null) break;
    }
    return { requested };
  }
}
