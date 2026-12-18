// The invalidation job (P3.9.3): marks the event's tags invalidated in the shared cache, which every
// storefront instance reads, then asks the CDN to purge the store's pages. A failure is retried,
// both steps again: they are idempotent.
import type { CacheTag } from '@sb/contracts';
import type { z } from 'zod';

import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { CdnProvider, TagInvalidator } from '../application/ports.ts';
import { invalidateCacheJob } from '../infrastructure/cache-jobs.ts';

export class CacheInvalidationProcessor implements JobProcessor<typeof invalidateCacheJob> {
  readonly job = invalidateCacheJob;
  readonly #tags: TagInvalidator;
  readonly #cdn: CdnProvider;

  constructor(tags: TagInvalidator, cdn: CdnProvider) {
    this.#tags = tags;
    this.#cdn = cdn;
  }

  async process(
    payload: z.output<typeof invalidateCacheJob.payload>,
  ): Promise<{ readonly tags: number }> {
    // Verified boundary: the payload schema allows only well-formed tags.
    const tags = payload.tags as CacheTag[];
    await this.#tags.invalidate(tags);
    await this.#cdn.purge([payload.storeTag as CacheTag]);
    return { tags: tags.length };
  }
}
