// Counting a store's visits (P6.4.2), in the worker: a unit of work for each day.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { CountVisits, DAYS_COUNTED } from '../application/counting.ts';
import { countVisitsJob } from '../infrastructure/analytics-jobs.ts';

@Injectable()
export class CountVisitsProcessor extends SteppedTenantJobProcessor<typeof countVisitsJob.data> {
  readonly job = countVisitsJob;
  readonly #visits: Pick<CountVisits, 'countDay'>;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(
    @Inject(CountVisits) visits: Pick<CountVisits, 'countDay'>,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#visits = visits;
    this.#stores = stores;
    this.#units = units;
  }

  protected async processSteps(
    _data: z.output<typeof countVisitsJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly days: number }> {
    for (let day = 0; day < DAYS_COUNTED; day += 1) {
      const isStore = await inStore(async () => {
        const store = await this.#stores.publicStore(this.#units.context.storeId);
        if (store === null) return false;
        await this.#visits.countDay(day, store.timezone);
        return true;
      });
      if (!isStore) return { days: day };
    }
    return { days: DAYS_COUNTED };
  }
}
