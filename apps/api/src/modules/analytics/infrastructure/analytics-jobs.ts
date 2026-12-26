// The jobs of analytics (P6.4.2; system architecture §10.2): every hour, each store's last days are
// counted again from their events.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

export const countVisitsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.count_visits_store',
  data: z.object({}),
});

/** A store's records of consent past their retention (security §9), every night. */
export const consentCleanupJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.consent_cleanup_store',
  data: z.object({}),
});

export const consentCleanupScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.consent_cleanup',
  payload: z.object({}),
  schedule: '10 4 * * *',
});

export const countVisitsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.count_visits',
  payload: z.object({}),
  schedule: '5 * * * *',
});
