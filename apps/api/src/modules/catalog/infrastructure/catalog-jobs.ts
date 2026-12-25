// The catalog's jobs (P6.8.4; system architecture §10.2), on the `scheduled` queue.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

/** Publishes one store's drafts whose time has come (CAT-012). */
export const publishProductsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.publish_products_store',
  data: z.object({}),
});

/** Every ten minutes: a product is published at most that much after its time. */
export const publishProductsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.publish_products',
  payload: z.object({}),
  schedule: '*/10 * * * *',
});
