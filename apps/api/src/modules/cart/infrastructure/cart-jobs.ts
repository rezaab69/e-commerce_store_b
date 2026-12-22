// The cart's jobs (P4.2.1; system architecture §10.2): every night, one cleanup job for each store,
// on the `scheduled` queue that holds retention work.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

/** One store's cleanup: expired carts and old abandoned checkouts (security §11). */
export const cartCleanupJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.cart_cleanup_store',
  data: z.object({}),
});

/** Every night, a cleanup job for each store. */
export const cartCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.cart_cleanup',
  payload: z.object({}),
  schedule: '50 4 * * *',
});
