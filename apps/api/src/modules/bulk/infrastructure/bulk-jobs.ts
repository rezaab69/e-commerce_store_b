// The bulk module's jobs (system architecture §10.2, the `bulk` queue): running one import or
// export, and each store's nightly cleanup. A job is enqueued once the unit that queued it has
// committed, so the worker always finds it queued. If Valkey does not take it in time, the job
// stays queued; the failure is reported, and starting another job or the next cleanup does not
// lose it: the cleanup enqueues the store's queued jobs again.
import type { Clock, Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { BulkQueue } from '../application/ports.ts';

export const bulkRunJob = defineTenantJob({
  queue: 'bulk',
  name: 'bulk.run',
  data: z.object({ jobId: z.uuid() }),
  // A job keeps its own position: BullMQ's retries resume it.
  options: { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } },
});

/** One store's cleanup (P2.7.1). */
export const bulkCleanupJob = defineTenantJob({
  queue: 'bulk',
  name: 'bulk.cleanup',
  data: z.object({}),
});

/** Every night, a cleanup job for each store. */
export const bulkCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.bulk_cleanup',
  payload: z.object({}),
  schedule: '40 4 * * *',
});

const ENQUEUE_TIMEOUT_MS = 2_000;

export class QueuedBulkJobs implements BulkQueue {
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'context' | 'afterCommit'>;
  readonly #onFailure: (error: unknown) => void;
  readonly #clock: Clock;

  constructor(
    queue: JobQueue,
    units: Pick<UnitOfWork, 'context' | 'afterCommit'>,
    clock: Clock,
    onFailure: (error: unknown) => void,
  ) {
    this.#queue = queue;
    this.#clock = clock;
    this.#units = units;
    this.#onFailure = onFailure;
  }

  run(jobId: Uuid): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(async () => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(`The bulk queue did not answer within ${String(ENQUEUE_TIMEOUT_MS)} ms`),
          );
        }, ENQUEUE_TIMEOUT_MS);
      });
      try {
        await Promise.race([
          enqueueTenantJob(
            this.#queue,
            { context },
            bulkRunJob,
            { jobId },
            { jobId: `bulk-run-${jobId}` },
          ),
          timeout,
        ]);
      } catch (error) {
        this.#onFailure(error);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async runLater(storeId: Uuid, jobId: Uuid, delayMs: number): Promise<void> {
    await enqueueTenantJob(
      this.#queue,
      { context: { storeId, actor: { kind: 'system', task: 'bulk-run' } } },
      bulkRunJob,
      { jobId },
      { delay: delayMs, jobId: `bulk-run-${jobId}-${String(this.#clock.now().getTime())}` },
    );
  }
}
