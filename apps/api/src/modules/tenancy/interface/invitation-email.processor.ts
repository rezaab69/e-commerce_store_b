// The worker side of invitation emails: one job per sending (system architecture §10.3). A retried
// job issues a fresh link, which retires the one it may already have sent.
import { Inject, Injectable } from '@nestjs/common';
import type { Uuid } from '@sb/core';
import type { z } from 'zod';

import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { invitationEmailJob } from '../infrastructure/invitation-email-queue.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

@Injectable()
export class InvitationEmailProcessor implements JobProcessor<typeof invitationEmailJob> {
  readonly job = invitationEmailJob;
  readonly #useCases: TenancyUseCases;

  constructor(@Inject(TENANCY_USE_CASES) useCases: TenancyUseCases) {
    this.#useCases = useCases;
  }

  async process(
    payload: z.output<typeof invitationEmailJob.payload>,
  ): Promise<{ outcome: string }> {
    // Verified boundary: the payload schema requires a UUID.
    const outcome = await this.#useCases.issueInvitationEmail.execute(payload.invitationId as Uuid);
    return { outcome };
  }
}
