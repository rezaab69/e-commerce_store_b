// The storefront module's job (system architecture §10.2, the `storefront-cache` queue): marks the
// tags of one event invalidated in the shared cache, then asks the CDN to purge the store's pages.
// Both are network calls, so they run here, after the event's unit of work committed, and are
// retried on their own; both are idempotent.
import { cacheTags } from '@sb/contracts';
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';

/** `<kind>:<identifier>` (storefront §8), of every kind there is; a host's is its hostname. */
const CACHE_TAG = z
  .string()
  .max(300)
  .regex(new RegExp(`^(?:${Object.keys(cacheTags).join('|')}):[a-z0-9_.-]+$`, 'u'));

export const invalidateCacheJob = defineJob({
  queue: 'storefront-cache',
  name: 'storefront-cache.invalidate',
  payload: z.object({
    tags: z.array(CACHE_TAG).min(1).max(100),
    storeTag: CACHE_TAG.startsWith('store:'),
  }),
  // Quick retries: the target is five seconds (NFR-PERF-10).
  options: { attempts: 8, backoff: { type: 'exponential', delay: 250 } },
});
