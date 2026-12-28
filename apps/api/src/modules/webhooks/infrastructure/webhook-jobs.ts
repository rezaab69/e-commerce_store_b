// The jobs of webhooks (system architecture §10.2): one run of sending for one webhook, and every ten
// minutes, for each store, a look for deliveries that should have been sent long ago. A job names a
// webhook; what is due is in the database alone.
import type { Clock, Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { RequestSending } from '../application/ports.ts';

export const sendWebhookJob = defineTenantJob({
  queue: 'webhooks-out',
  name: 'webhooks-out.send',
  data: z.object({ webhookId: z.uuid() }),
});

export const resumeWebhooksJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.webhooks_resume_store',
  data: z.object({}),
});

export const resumeWebhooksScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.webhooks_resume',
  payload: z.object({}),
  schedule: '*/10 * * * *',
});

/** Queues a run at `at`: one for each moment, or as many as are asked for when it is now. */
export async function queueRun(
  queue: JobQueue,
  context: StoreContext,
  clock: Clock,
  webhookId: Uuid,
  at?: Date,
): Promise<void> {
  const delay = at === undefined ? 0 : at.getTime() - clock.now().getTime();
  await enqueueTenantJob(
    queue,
    { context },
    sendWebhookJob,
    { webhookId },
    // Never the same identifier for a run at once: the run that asks may still have it.
    delay > 0 && at !== undefined
      ? { delay, jobId: `webhook-${webhookId}-${String(at.getTime())}` }
      : {},
  );
}

/**
 * Asks for a run once the open unit has committed. A queue that cannot be reached delays the
 * delivery until the next look for forgotten ones, and fails nobody's work.
 */
export function requestSending(
  queue: JobQueue,
  units: Pick<UnitOfWork, 'afterCommit' | 'context'>,
  clock: Clock,
  onFailure: (error: unknown) => void,
): RequestSending {
  return async (webhookId, at) => {
    const { context } = units;
    await units.afterCommit(async () => {
      try {
        await queueRun(queue, context, clock, webhookId, at);
      } catch (error) {
        onFailure(error);
      }
    });
  };
}
