// The invalidation worker's subscriber (storefront §8; P3.9.3): every event that changes what
// shoppers see becomes the tags it invalidates, read in the event's unit of work (the product of a
// variant whose stock changed). The tags are marked in the shared cache and purged at the CDN by a
// job, enqueued once the unit has committed: no network call inside the transaction.
import type { EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import { enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import type { CatalogVariants } from '../../catalog/index.ts';
import {
  INVALIDATING_EVENTS,
  type Invalidation,
  invalidationOf,
  InvalidationRefused,
} from '../application/cache-invalidation.ts';
import { invalidateCacheJob } from '../infrastructure/cache-jobs.ts';

export class CacheInvalidationSubscriber implements EventSubscriber {
  readonly name = 'storefront.invalidate_cache';
  readonly events = INVALIDATING_EVENTS;
  readonly #variants: Pick<CatalogVariants, 'settings'>;
  readonly #units: Pick<UnitOfWork, 'afterCommit'>;
  readonly #queue: JobQueue;
  readonly #onFailure: (error: unknown) => void;

  constructor(
    variants: Pick<CatalogVariants, 'settings'>,
    units: Pick<UnitOfWork, 'afterCommit'>,
    queue: JobQueue,
    onFailure: (error: unknown) => void,
  ) {
    this.#variants = variants;
    this.#units = units;
    this.#queue = queue;
    this.#onFailure = onFailure;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const invalidation = await this.#invalidationOf(event);
    if (invalidation === null) return;
    const payload = { tags: [...invalidation.tags], storeTag: invalidation.storeTag };
    await this.#units.afterCommit(() =>
      enqueueJob(this.#queue, invalidateCacheJob, payload).then(
        () => undefined,
        (error: unknown) => {
          this.#onFailure(error);
        },
      ),
    );
  }

  async #invalidationOf(event: EventEnvelope): Promise<Invalidation | null> {
    try {
      return await invalidationOf(event, {
        productsOfVariants: async (variantIds) => {
          const found = await this.#variants.settings(variantIds, { lock: false });
          return new Map([...found].map(([id, { productId }]): [Uuid, Uuid] => [id, productId]));
        },
      });
    } catch (error) {
      // An event it cannot handle is a defect: retrying cannot help.
      if (error instanceof InvalidationRefused) throw new UnrecoverableError(error.message);
      throw error;
    }
  }
}
