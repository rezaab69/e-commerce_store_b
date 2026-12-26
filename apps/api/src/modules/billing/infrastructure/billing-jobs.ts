// The jobs of subscription billing (P7.2.5). What is due is in the database, so a job that is lost
// costs one round.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';

/** Renewals to invoice, periods that ended, offers that ran out. */
export const billingCycleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.billing_cycle',
  payload: z.object({}),
  schedule: '*/10 * * * *',
  options: { attempts: 1 },
});

/** Payments whose browser never came back. */
export const billingPaymentsJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.billing_payments',
  payload: z.object({}),
  schedule: '* * * * *',
  options: { attempts: 1 },
});
