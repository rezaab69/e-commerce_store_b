// The media module's jobs (system architecture §10.2, the `media` queue) and how a request asks for
// an inspection. The job is enqueued once the unit that marked the media `processing` has
// committed, so the worker always finds it so. A request does not wait long for Valkey: when the
// job cannot be taken in time, the failure is reported, the request answers as usual, and the
// nightly cleanup asks again for inspections that have waited an hour.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { InspectionRequests } from '../application/ports.ts';

export const mediaInspectionJob = defineTenantJob({
  queue: 'media',
  name: 'media.inspect',
  data: z.object({ mediaId: z.uuid() }),
});

/** One store's cleanup (P2.1.5). */
export const mediaCleanupJob = defineTenantJob({
  queue: 'media',
  name: 'media.cleanup',
  data: z.object({}),
});

/** Every night, a cleanup job for each store. */
export const mediaCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.media_cleanup',
  payload: z.object({}),
  schedule: '20 4 * * *',
});

const ENQUEUE_TIMEOUT_MS = 2_000;

export class QueuedInspectionRequests implements InspectionRequests {
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'context' | 'afterCommit'>;
  readonly #onFailure: (error: unknown) => void;
  readonly #timeoutMs: number;

  constructor(
    queue: JobQueue,
    units: Pick<UnitOfWork, 'context' | 'afterCommit'>,
    onFailure: (error: unknown) => void,
    timeoutMs = ENQUEUE_TIMEOUT_MS,
  ) {
    this.#queue = queue;
    this.#units = units;
    this.#onFailure = onFailure;
    this.#timeoutMs = timeoutMs;
  }

  /** Inside a unit of work: the job belongs to the unit's store and waits for its commit. */
  request(mediaId: Uuid): Promise<void> {
    const { context } = this.#units;
    return this.#units.afterCommit(() => this.#enqueue({ context }, mediaId));
  }

  async #enqueue(units: Pick<UnitOfWork, 'context'>, mediaId: Uuid): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`The media queue did not answer within ${String(this.#timeoutMs)} ms`));
      }, this.#timeoutMs);
    });
    try {
      await Promise.race([
        enqueueTenantJob(this.#queue, units, mediaInspectionJob, { mediaId }),
        timeout,
      ]);
    } catch (error) {
      this.#onFailure(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
