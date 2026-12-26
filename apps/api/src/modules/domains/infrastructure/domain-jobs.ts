// The job that looks at domains (P5.7.2): every minute for what is due, and at once when a merchant
// adds a domain or asks. What is due is in the database, so a job that is lost costs a minute.
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';

export const domainChecksJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.domain_checks',
  payload: z.object({}),
  schedule: '* * * * *',
  // The next minute is the retry.
  options: { attempts: 1 },
});
