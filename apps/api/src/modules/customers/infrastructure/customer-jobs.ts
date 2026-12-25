// The jobs of customers (P4-WP3; system architecture §10.2): the email with a sign-in code, and every
// night the deletion of each store's ended codes and sessions (security §11). The code's job names
// the request alone: the worker makes the code, so neither Valkey nor a log ever holds it.
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { SignInCodeRequests } from '../application/ports.ts';

export const signInCodeEmailJob = defineTenantJob({
  queue: 'email',
  name: 'email.customer_sign_in_code',
  data: z.object({ codeId: z.uuid() }),
});

export const signInCleanupJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.customer_sign_in_cleanup_store',
  data: z.object({}),
});

/** Every night, a cleanup job for each store. */
export const signInCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.customer_sign_in_cleanup',
  payload: z.object({}),
  schedule: '10 5 * * *',
});

/** Counts a store's segments again (P6.1.2). */
export const segmentCountsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.segment_counts_store',
  data: z.object({}),
});

/** Every hour: conditions on days change by themselves. */
export const segmentCountsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.segment_counts',
  payload: z.object({}),
  schedule: '25 * * * *',
});

const ENQUEUE_TIMEOUT_MS = 2_000;

/**
 * Enqueues the job once the request's unit has committed, so that the worker finds the request. A
 * shopper does not wait long for Valkey: a job it does not take in time is reported, and the
 * answer stays the same, as the shopper can ask again.
 */
export class QueuedSignInCodes implements SignInCodeRequests {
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

  request(codeId: string): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(async () => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('The email queue did not answer in time'));
        }, ENQUEUE_TIMEOUT_MS);
      });
      try {
        await Promise.race([
          enqueueTenantJob(this.#queue, { context }, signInCodeEmailJob, { codeId }),
          timeout,
        ]);
      } catch (error) {
        this.#onFailure(error);
      } finally {
        clearTimeout(timer);
      }
    });
  }
}
