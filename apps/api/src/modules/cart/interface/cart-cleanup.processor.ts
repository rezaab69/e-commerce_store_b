// The worker side of the cart module (P4.2.1): each store's nightly cleanup of carts, and the
// nightly job that starts one for each store. A cleanup deletes in batches, each in a unit of work
// of its own, so that no transaction stays open long however many carts a store has.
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
import { CartCleanup, CLEANUP_BATCH } from '../application/cleanup.ts';
import { cartCleanupJob, cartCleanupScheduleJob } from '../infrastructure/cart-jobs.ts';
import { CART_SCHEDULED_QUEUE } from '../cart.tokens.ts';

/** Batches per job: a store with more expired carts finishes the next night. */
const MAX_BATCHES = 100;

@Injectable()
export class CartCleanupProcessor extends SteppedTenantJobProcessor<typeof cartCleanupJob.data> {
  readonly job = cartCleanupJob;
  readonly #cleanup: CartCleanup;

  constructor(@Inject(CartCleanup) cleanup: CartCleanup, @Inject(UnitOfWork) units: UnitOfWork) {
    super(units);
    this.#cleanup = cleanup;
  }

  protected async processSteps(
    _data: z.output<typeof cartCleanupJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly deleted: number }> {
    let deleted = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const count = await inStore(() => this.#cleanup.batch());
      deleted += count;
      if (count < CLEANUP_BATCH) break;
    }
    return { deleted };
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class CartCleanupScheduleProcessor implements JobProcessor<typeof cartCleanupScheduleJob> {
  readonly job = cartCleanupScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(CART_SCHEDULED_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One cleanup job per store, identified by the store and the day: a retry enqueues none twice. */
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
          cartCleanupJob,
          {},
          { jobId: `cart-cleanup-${storeId}-${day}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
