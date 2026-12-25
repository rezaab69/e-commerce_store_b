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

/** Finds one store's abandoned checkouts (CHK-010). */
export const abandonedCheckoutsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.abandoned_checkouts_store',
  data: z.object({}),
});

/** Every ten minutes: an email is asked for at most that much later than the store wants it. */
export const abandonedCheckoutsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.abandoned_checkouts',
  payload: z.object({}),
  schedule: '*/10 * * * *',
});

/** Every night, a cleanup job for each store. */
export const cartCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.cart_cleanup',
  payload: z.object({}),
  schedule: '50 4 * * *',
});
