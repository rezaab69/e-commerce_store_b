// The job that has a payment's provider give money back (P4.9.3). An event of the outbox asks for
// it, in the transaction that recorded the refund, so none is lost.
import { z } from 'zod';

import { defineTenantJob } from '../../../runtime/queue/tenant-job.ts';

export const makeRefundJob = defineTenantJob({
  queue: 'payments',
  name: 'payments.make_refund',
  data: z.object({ orderId: z.uuid(), refundId: z.uuid() }),
});
