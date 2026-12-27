// The worker side of account emails: one job per email (system architecture §10.3). A retried job
// issues a fresh link and retires the one it may already have sent.
import { Inject, Injectable } from '@nestjs/common';
import type { Uuid } from '@sb/core';
import type { z } from 'zod';

import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import { accountEmailJob } from '../infrastructure/account-email-queue.ts';

@Injectable()
export class AccountEmailProcessor implements JobProcessor<typeof accountEmailJob> {
  readonly job = accountEmailJob;
  readonly #useCases: IdentityUseCases;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases) {
    this.#useCases = useCases;
  }

  async process(payload: z.output<typeof accountEmailJob.payload>): Promise<{ outcome: string }> {
    const outcome = await this.#useCases.issueAccountEmail.execute({
      kind: payload.kind,
      // Verified boundary: the payload schema requires a UUID.
      userId: payload.userId as Uuid,
      signInId: payload.signInId as Uuid | undefined,
    });
    return { outcome };
  }
}
