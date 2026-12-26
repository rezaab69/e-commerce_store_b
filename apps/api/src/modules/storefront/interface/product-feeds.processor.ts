// Making a store's product feeds, in the worker (P6.5.4): stepped, as it writes to object storage
// between its units of work.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { MakeProductFeeds } from '../application/product-feeds.ts';
import { productFeedsJob } from '../infrastructure/feed-jobs.ts';

@Injectable()
export class ProductFeedsProcessor extends SteppedTenantJobProcessor<typeof productFeedsJob.data> {
  readonly job = productFeedsJob;
  readonly #feeds: Pick<MakeProductFeeds, 'execute'>;

  constructor(
    @Inject(MakeProductFeeds) feeds: Pick<MakeProductFeeds, 'execute'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#feeds = feeds;
  }

  protected processSteps(
    data: z.output<typeof productFeedsJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<{ readonly made: number }> {
    return this.#feeds.execute(store.storeId, inStore, data);
  }
}
