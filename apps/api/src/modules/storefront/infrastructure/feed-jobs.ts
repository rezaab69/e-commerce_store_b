// The jobs that make product feeds (P6.5.4; system architecture §10.2): soon after a merchant turned
// one on, and each hour for whatever store has one that is six hours old.
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, type JobQueue } from '../../../runtime/queue/job.ts';
import { defineTenantJob, enqueueTenantJob } from '../../../runtime/queue/tenant-job.ts';

/** Feeds of large stores take minutes: they go with the imports and exports. */
export const productFeedsJob = defineTenantJob({
  queue: 'bulk',
  name: 'bulk.product_feeds',
  data: z.object({ all: z.boolean().default(false) }),
});

export const productFeedsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.product_feeds',
  payload: z.object({}),
  schedule: '25 * * * *',
});

/** Asks for the feeds of the open unit's store once it has committed; a failure waits an hour. */
export function requestFeeds(
  queue: JobQueue,
  units: Pick<UnitOfWork, 'afterCommit' | 'context'>,
  onFailure: (error: unknown) => void,
): () => Promise<void> {
  return () => {
    const { context } = units;
    return units.afterCommit(async () => {
      try {
        await enqueueTenantJob(queue, { context }, productFeedsJob, { all: true });
      } catch (error) {
        onFailure(error);
      }
    });
  };
}
