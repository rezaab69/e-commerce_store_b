// Finding a store's abandoned checkouts (P6.3.1), every ten minutes in the worker: after as many
// hours as the store's checkout settings say. Each batch is a unit of work of its own, with the
// events of the carts it found, so that a job that runs twice records none twice.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import { GetCheckoutSettings } from '../../tenancy/index.ts';
import { AbandonedCarts, DETECTION_BATCH } from '../application/abandoned.ts';
import { abandonedCheckoutsJob } from '../infrastructure/cart-jobs.ts';

/** Batches per job: the next run goes on with the rest. */
const MAX_BATCHES = 20;

@Injectable()
export class AbandonedCheckoutsProcessor extends SteppedTenantJobProcessor<
  typeof abandonedCheckoutsJob.data
> {
  readonly job = abandonedCheckoutsJob;
  readonly #carts: Pick<AbandonedCarts, 'detect'>;
  readonly #settings: Pick<GetCheckoutSettings, 'execute'>;

  constructor(
    @Inject(AbandonedCarts) carts: Pick<AbandonedCarts, 'detect'>,
    @Inject(GetCheckoutSettings) settings: Pick<GetCheckoutSettings, 'execute'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#carts = carts;
    this.#settings = settings;
  }

  protected async processSteps(
    _data: z.output<typeof abandonedCheckoutsJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly found: number }> {
    let found = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const count = await inStore(async () => {
        const { recovery } = await this.#settings.execute();
        return this.#carts.detect(recovery.afterHours);
      });
      found += count;
      if (count < DETECTION_BATCH) break;
    }
    return { found };
  }
}
