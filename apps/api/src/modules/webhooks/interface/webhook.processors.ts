import type { Clock, Uuid } from '@sb/core';
import type { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import {
  SteppedTenantJobProcessor,
  type StoreStep,
  TenantJobProcessor,
} from '../../../runtime/queue/tenant-job.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { AppWebhooks } from '../application/app-webhooks.ts';
import type { ResumeDeliveries, SendDeliveries, SendingReport } from '../application/sending.ts';
import { queueRun, resumeWebhooksJob, sendWebhookJob } from '../infrastructure/webhook-jobs.ts';

/** Sends what is due to a webhook, and queues the next run when there is more to come. */
export class SendWebhookProcessor extends SteppedTenantJobProcessor<typeof sendWebhookJob.data> {
  readonly job = sendWebhookJob;
  readonly #sending: Pick<SendDeliveries, 'execute'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    sending: Pick<SendDeliveries, 'execute'>,
    units: UnitOfWork,
    queue: JobQueue,
    clock: Clock,
  ) {
    super(units);
    this.#sending = sending;
    this.#queue = queue;
    this.#clock = clock;
  }

  protected async processSteps(
    { webhookId }: z.output<typeof sendWebhookJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<SendingReport> {
    // Verified boundary: the payload's schema checked that it is a UUID.
    const id = webhookId as Uuid;
    const report = await this.#sending.execute(store.storeId, id, inStore);
    if (report.next !== null) {
      await queueRun(this.#queue, store, this.#clock, id, report.next);
    }
    return report;
  }
}

export class ResumeWebhooksProcessor extends TenantJobProcessor<typeof resumeWebhooksJob.data> {
  readonly job = resumeWebhooksJob;
  readonly #resume: Pick<ResumeDeliveries, 'execute'>;
  readonly #apps: Pick<AppWebhooks, 'tidy'>;

  constructor(
    resume: Pick<ResumeDeliveries, 'execute'>,
    apps: Pick<AppWebhooks, 'tidy'>,
    units: UnitOfWork,
  ) {
    super(units);
    this.#resume = resume;
    this.#apps = apps;
  }

  protected async processInStore(): Promise<{ readonly webhooks: number }> {
    await this.#apps.tidy();
    return { webhooks: await this.#resume.execute() };
  }
}
