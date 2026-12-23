// The jobs of notifications (P4-WP10; system architecture §10.2): one email of the log to send, the
// reading of returned email, and every night the deletion of each store's old log. A job names an
// email of the log; what it says and to whom is in the database alone.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { EmailRequests } from '../application/ports.ts';

/** With the waits between them, a mail server may be away for an hour and a half. */
export const NOTIFICATION_ATTEMPTS = 10;

export const notificationJob = defineTenantJob({
  queue: 'email',
  name: 'email.notification',
  data: z.object({ emailId: z.uuid() }),
  options: {
    attempts: NOTIFICATION_ATTEMPTS,
    backoff: { type: 'exponential', delay: 10_000 },
  },
});

export const returnedEmailJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.returned_email',
  payload: z.object({}),
  schedule: '*/5 * * * *',
  // The next tick reads what this one could not.
  options: { attempts: 1 },
});

export const emailLogCleanupJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.email_log_cleanup_store',
  data: z.object({}),
});

/** Every night, a cleanup job for each store. */
export const emailLogCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.email_log_cleanup',
  payload: z.object({}),
  schedule: '40 5 * * *',
});

/**
 * Enqueues inside the unit of work that logs the email, so that no email is logged and then
 * forgotten. The worker may come before the unit has committed, and then waits for it.
 */
export class QueuedEmails implements EmailRequests {
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(queue: JobQueue, units: Pick<UnitOfWork, 'context'>) {
    this.#queue = queue;
    this.#units = units;
  }

  async request(id: Uuid): Promise<void> {
    await enqueueTenantJob(
      this.#queue,
      { context: this.#units.context },
      notificationJob,
      { emailId: id },
      { jobId: `notification-${id}` },
    );
  }
}
