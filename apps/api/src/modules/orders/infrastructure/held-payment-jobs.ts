// The jobs of held payments (P6.7.5; PAY-009): what staff asked of one, in the transaction that
// recorded it, and the hourly look at every one a store has.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

export const actOnPaymentJob = defineTenantJob({
  queue: 'payments',
  name: 'payments.act_on_held',
  data: z.object({ orderId: z.uuid() }),
});

export const reviewHeldPaymentsJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.held_payments_store',
  data: z.object({}),
});

export const reviewHeldPaymentsScheduleJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.held_payments',
  payload: z.object({}),
  schedule: '15 * * * *',
});
