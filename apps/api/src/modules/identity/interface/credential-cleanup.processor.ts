// The nightly deletion of ended sessions and spent emailed tokens (security §9).
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { defineJob } from '../../../runtime/queue/job.ts';
import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { DeletedCredentials } from '../application/retention.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';

export const credentialCleanupJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.identity_cleanup',
  payload: z.object({}),
  schedule: '40 3 * * *',
});

@Injectable()
export class CredentialCleanupProcessor implements JobProcessor<typeof credentialCleanupJob> {
  readonly job = credentialCleanupJob;
  readonly #useCases: IdentityUseCases;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases) {
    this.#useCases = useCases;
  }

  process(): Promise<DeletedCredentials> {
    return this.#useCases.deleteSpentCredentials.execute();
  }
}
