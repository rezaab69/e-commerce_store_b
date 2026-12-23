// The worker side of the checkout (P4.7.3, P4.7.4): settling payments, and the hourly sweep of the
// carts whose payment is over, the reservation reaper of commerce flows §6.2. Both ask the
// provider, so they run in steps of their own.
import { Inject, Injectable } from '@nestjs/common';
import { type Clock, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobContext, JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { CartLocks } from '../../cart/index.ts';
import { PaymentReconciliation } from '../../payments/index.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { CompleteCheckout } from '../application/completing.ts';
import { CHECKOUT_SCHEDULED_QUEUE } from '../checkout.tokens.ts';
import {
  checkoutSweepJob,
  checkoutSweepScheduleJob,
  settleCheckoutJob,
} from '../infrastructure/checkout-jobs.ts';

@Injectable()
export class SettleCheckoutProcessor extends SteppedTenantJobProcessor<
  typeof settleCheckoutJob.data
> {
  readonly job = settleCheckoutJob;
  readonly #completion: CompleteCheckout;

  constructor(
    @Inject(CompleteCheckout) completion: CompleteCheckout,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#completion = completion;
  }

  protected async processSteps(
    { sessionId }: z.output<typeof settleCheckoutJob.data>,
    { store }: { readonly store: StoreContext },
  ): Promise<{ readonly outcome: string }> {
    // Verified boundary: the job's schema checked that the identifier is a UUID.
    const settled = await this.#completion.settle(store, sessionId as Uuid);
    if (settled.ok) return { outcome: settled.value.kind };
    // The process ended before the payment was opened: the sweep opens the cart again.
    if (settled.error.code === 'not_found') return { outcome: 'not_found' };
    throw new Error(`Settling a payment failed: ${settled.error.code}`);
  }
}

const SWEEP_LIMIT = 500;
/** The job at the end of each payment comes first. */
const SWEEP_AFTER_MS = 5 * 60_000;

@Injectable()
export class CheckoutSweepProcessor extends SteppedTenantJobProcessor<
  typeof checkoutSweepJob.data
> {
  readonly job = checkoutSweepJob;
  readonly #completion: CompleteCheckout;
  readonly #reconciliation: Pick<PaymentReconciliation, 'run'>;
  readonly #locks: CartLocks;
  readonly #clock: Clock;

  constructor(
    @Inject(CompleteCheckout) completion: CompleteCheckout,
    @Inject(PaymentReconciliation) reconciliation: Pick<PaymentReconciliation, 'run'>,
    @Inject(CartLocks) locks: CartLocks,
    @Inject(CLOCK) clock: Clock,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#completion = completion;
    this.#reconciliation = reconciliation;
    this.#locks = locks;
    this.#clock = clock;
  }

  /**
   * The carts whose payment is over, then what the providers hold that the platform did not expect
   * (P4.12.3). One payment that cannot be settled does not keep the others waiting; it fails the job.
   */
  protected async processSteps(
    _data: z.output<typeof checkoutSweepJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<{ readonly settled: number; readonly returned: number }> {
    const before = new Date(this.#clock.now().getTime() - SWEEP_AFTER_MS);
    const overdue = await inStore(() => this.#locks.overdue(before, SWEEP_LIMIT));
    const failed: string[] = [];
    for (const { cartId, paymentSessionId } of overdue) {
      const settled = await this.#completion.settle(store, paymentSessionId);
      const outcome =
        !settled.ok && settled.error.code === 'not_found'
          ? await this.#locks.release(store, cartId, { as: 'expired', paymentSessionId })
          : settled;
      if (!outcome.ok) {
        const id = encodeTypeId(ID_PREFIXES.paymentSession, paymentSessionId);
        failed.push(`${id}: ${outcome.error.code}`);
      }
    }
    const { failures, returned, unsettled } = await this.#reconciliation.run(store);
    failed.push(...failures);
    for (const sessionId of unsettled) {
      const settled = await this.#completion.settle(store, sessionId);
      if (!settled.ok) {
        const id = encodeTypeId(ID_PREFIXES.paymentSession, sessionId);
        failed.push(`${id}: ${settled.error.code}`);
      }
    }
    if (failed.length > 0) throw new Error(`Payments not settled: ${failed.join(', ')}`);
    return { settled: overdue.length + unsettled.length, returned };
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class CheckoutSweepScheduleProcessor implements JobProcessor<
  typeof checkoutSweepScheduleJob
> {
  readonly job = checkoutSweepScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(CHECKOUT_SCHEDULED_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One sweep per store, identified by the store and the hour: a retry enqueues none twice. */
  async process(
    _payload: unknown,
    { jobId }: Pick<JobContext, 'jobId'>,
  ): Promise<{ readonly stores: number }> {
    const hour = this.#clock.now().toISOString().slice(0, 13).replace('T', '-');
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          this.#queue,
          { context: { storeId, actor: { kind: 'job', job: this.job.name, jobId } } },
          checkoutSweepJob,
          {},
          { jobId: `checkout-sweep-${storeId}-${hour}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
