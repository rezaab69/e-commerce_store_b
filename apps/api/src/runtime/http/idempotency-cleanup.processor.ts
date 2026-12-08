// The nightly deletion of idempotency keys whose 24 hours are over (API design §6.2; data model
// §3). A lookup already ignores them; this keeps the table small.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@sb/core';
import { z } from 'zod';

import { PostgresIdempotencyStore } from '../database/idempotency-store.ts';
import { defineJob } from '../queue/job.ts';
import type { JobProcessor } from '../queue/worker-host.ts';
import { CLOCK } from '../tokens.ts';

export const idempotencyCleanupJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.idempotency_cleanup',
  payload: z.object({}),
  schedule: '50 3 * * *',
});

@Injectable()
export class IdempotencyCleanupProcessor implements JobProcessor<typeof idempotencyCleanupJob> {
  readonly job = idempotencyCleanupJob;
  readonly #keys: Pick<PostgresIdempotencyStore, 'deleteExpired'>;
  readonly #clock: Clock;

  constructor(
    @Inject(PostgresIdempotencyStore) keys: Pick<PostgresIdempotencyStore, 'deleteExpired'>,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#keys = keys;
    this.#clock = clock;
  }

  async process(): Promise<{ readonly deleted: number }> {
    return { deleted: await this.#keys.deleteExpired(this.#clock.now()) };
  }
}
