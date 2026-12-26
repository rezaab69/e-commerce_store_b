// The reviews' jobs (P6.8.2; system architecture §10.2), on the `scheduled` queue.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

/** Asks one store's shoppers for reviews of what they received. */
export const requestReviewsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.review_requests_store',
  data: z.object({}),
});

export const requestReviewsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.review_requests',
  payload: z.object({}),
  schedule: '20 9 * * *',
});
