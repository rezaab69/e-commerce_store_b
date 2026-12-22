// The jobs of payments (system architecture §10.2): asking a provider about a payment whose shopper
// has not come back, processing a notification, and each store's nightly round, which deletes old
// notifications and looks again at payments nobody finished. Jobs name rows and hold nothing else.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { PaymentWork } from '../application/ports.ts';

/** From half a minute: a provider that is down stays down for a while. */
const RETRIES = { attempts: 6, backoff: { type: 'exponential', delay: 30_000 } };

export const paymentCheckJob = defineTenantJob({
  queue: 'payments',
  name: 'payments.check',
  data: z.object({ sessionId: z.uuid() }),
  options: RETRIES,
});

export const paymentNotificationJob = defineTenantJob({
  queue: 'payments',
  name: 'payments.process_notification',
  data: z.object({ notificationId: z.uuid() }),
  options: RETRIES,
});

export const paymentNightlyJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.payment_nightly_store',
  data: z.object({}),
});

/** Every night, the round of each store. */
export const paymentNightlyScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.payment_nightly',
  payload: z.object({}),
  schedule: '30 5 * * *',
});

const ENQUEUE_TIMEOUT_MS = 2_000;

/** Enqueues once the open unit has committed, so that the worker finds what it reads. */
export class QueuedPaymentWork implements PaymentWork {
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

  /**
   * A failure is reported and nothing more: the payment exists, the shopper is on their way to it,
   * and the nightly round finds what this job would have.
   */
  check(sessionId: Uuid, delayMs: number): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(async () => {
      try {
        await inTime(
          enqueueTenantJob(
            this.#queue,
            { context },
            paymentCheckJob,
            { sessionId },
            { delay: delayMs, jobId: `payment-check-${sessionId}` },
          ),
        );
      } catch (error) {
        this.#onFailure(error);
      }
    });
  }

  /** A failure reaches the provider, which sends the notification again. */
  processNotification(notificationId: Uuid): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(async () => {
      await inTime(
        enqueueTenantJob(
          this.#queue,
          { context },
          paymentNotificationJob,
          { notificationId },
          { jobId: `payment-notification-${notificationId}` },
        ),
      );
    });
  }
}

/** A request does not wait long for Valkey. */
async function inTime(enqueued: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The payments queue did not answer in time'));
    }, ENQUEUE_TIMEOUT_MS);
  });
  try {
    await Promise.race([enqueued, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
