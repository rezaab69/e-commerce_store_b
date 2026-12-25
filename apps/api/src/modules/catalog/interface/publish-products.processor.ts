// Publishing the drafts of a store whose time has come (CAT-012), each batch in a unit of its own.
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { SteppedTenantJobProcessor, type StoreStep } from '../../../runtime/queue/tenant-job.ts';
import { type CatalogUseCases, PUBLISH_BATCH } from '../application/products.ts';
import { CATALOG_USE_CASES } from '../catalog.tokens.ts';
import { publishProductsJob } from '../infrastructure/catalog-jobs.ts';

/** Batches per job: the next run goes on with the rest. */
const MAX_BATCHES = 20;

@Injectable()
export class PublishProductsProcessor extends SteppedTenantJobProcessor<
  typeof publishProductsJob.data
> {
  readonly job = publishProductsJob;
  readonly #useCases: Pick<CatalogUseCases, 'publishDueProducts'>;

  constructor(
    @Inject(CATALOG_USE_CASES) useCases: Pick<CatalogUseCases, 'publishDueProducts'>,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#useCases = useCases;
  }

  protected async processSteps(
    _data: z.output<typeof publishProductsJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly published: number }> {
    let published = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const count = await inStore(() => this.#useCases.publishDueProducts.execute());
      published += count;
      if (count < PUBLISH_BATCH) break;
    }
    return { published };
  }
}
