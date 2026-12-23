// The jobs of the checkout (commerce flows §6.2; system architecture §10.2): settling one payment,
// asked for by the payment's events and at the end of its time; and every hour each store's sweep,
// which settles what the others lost, so that no stock stays held for a payment that is over.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { CheckoutDependencies } from '../application/ports.ts';

/** From half a minute: a provider that is down stays down for a while. */
const RETRIES = { attempts: 6, backoff: { type: 'exponential', delay: 30_000 } };

export const settleCheckoutJob = defineTenantJob({
  queue: 'payments',
  name: 'payments.settle_checkout',
  data: z.object({ sessionId: z.uuid() }),
  options: RETRIES,
});

export const checkoutSweepJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.checkout_sweep_store',
  data: z.object({}),
});

export const checkoutSweepScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.checkout_sweep',
  payload: z.object({}),
  schedule: '20 * * * *',
});

/** Enqueues once the open unit has committed. What cannot be queued, the sweep finds. */
export class QueuedCheckoutWork {
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'afterCommit' | 'context'>;
  readonly #onFailure: (error: unknown) => void;

  constructor(
    queue: JobQueue,
    units: Pick<UnitOfWork, 'afterCommit' | 'context'>,
    onFailure: (error: unknown) => void,
  ) {
    this.#queue = queue;
    this.#units = units;
    this.#onFailure = onFailure;
  }

  settleAfter: CheckoutDependencies['work']['settleAfter'] = (sessionId, delayMs) =>
    this.#enqueue(sessionId, `checkout-settle-${sessionId}-end`, delayMs);

  /** For the event `eventId`: delivered again, it is the same job. */
  settleNow(sessionId: Uuid, eventId: string): Promise<void> {
    return this.#enqueue(sessionId, `checkout-settle-${sessionId}-${eventId}`, 0);
  }

  #enqueue(sessionId: Uuid, jobId: string, delay: number): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(async () => {
      // A request does not wait for Valkey: the job is not needed for its answer.
      const queued = enqueueTenantJob(
        this.#queue,
        { context },
        settleCheckoutJob,
        { sessionId },
        { jobId, delay },
      ).catch(this.#onFailure);
      await Promise.race([queued, new Promise((resolve) => setTimeout(resolve, 1_000).unref())]);
    });
  }
}
