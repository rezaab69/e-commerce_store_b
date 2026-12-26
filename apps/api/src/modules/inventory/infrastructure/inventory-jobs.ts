// The inventory's jobs (P6.8.3; system architecture §10.2), on the `scheduled` queue.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

/** Tells one store what runs out, in the morning of its own time zone. */
export const lowStockJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.low_stock_store',
  data: z.object({}),
});

export const lowStockScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.low_stock',
  payload: z.object({}),
  schedule: '5 * * * *',
});
