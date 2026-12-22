// The worker side of the payments module (P4.6.6). Checks and notifications call the provider, so
// they run in steps of their own; the session's lease keeps two of them off one payment at a time,
// and the one that finds it taken comes back later.
import { Inject, Injectable } from '@nestjs/common';
import type { AppError, Clock, Uuid } from '@sb/core';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobContext, JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { NOTIFICATION_PURGE_BATCH, PaymentNotifications } from '../application/notifications.ts';
import { PaymentSessions } from '../application/sessions.ts';
import {
  paymentCheckJob,
  paymentNightlyJob,
  paymentNightlyScheduleJob,
  paymentNotificationJob,
} from '../infrastructure/payment-jobs.ts';
import { PAYMENTS_QUEUE, PAYMENTS_SCHEDULED_QUEUE } from '../payments.tokens.ts';

/** Fails the job, which is tried again; the message holds the code alone. */
function failed(what: string, { code }: AppError): Error {
  return new Error(`${what} failed: ${code}`);
}

const BUSY_RETRY_MS = 5_000;

@Injectable()
export class PaymentCheckProcessor extends SteppedTenantJobProcessor<typeof paymentCheckJob.data> {
  readonly job = paymentCheckJob;
  readonly #sessions: PaymentSessions;

  constructor(
    @Inject(PaymentSessions) sessions: PaymentSessions,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#sessions = sessions;
  }

  protected async processSteps(
    { sessionId }: z.output<typeof paymentCheckJob.data>,
    { store }: { readonly store: StoreContext },
    { retryLater }: JobContext,
  ): Promise<void> {
    // Verified boundary: the job's schema checked that the identifier is a UUID.
    const checked = await this.#sessions.check(store, sessionId as Uuid);
    if (!checked.ok) throw failed('The check of a payment', checked.error);
    if (checked.value.again !== null) await retryLater(checked.value.again);
  }
}

@Injectable()
export class PaymentNotificationProcessor extends SteppedTenantJobProcessor<
  typeof paymentNotificationJob.data
> {
  readonly job = paymentNotificationJob;
  readonly #notifications: PaymentNotifications;

  constructor(
    @Inject(PaymentNotifications) notifications: PaymentNotifications,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#notifications = notifications;
  }

  protected async processSteps(
    { notificationId }: z.output<typeof paymentNotificationJob.data>,
    { store }: { readonly store: StoreContext },
    { retryLater }: JobContext,
  ): Promise<{ readonly outcome: 'processed' | 'ignored' }> {
    // Verified boundary: the job's schema checked that the identifier is a UUID.
    const processed = await this.#notifications.process(store, notificationId as Uuid);
    if (processed.ok) return { outcome: processed.value };
    if (processed.error.code === 'conflict') return retryLater(BUSY_RETRY_MS);
    throw failed('The processing of a notification', processed.error);
  }
}

/** Batches of notifications per night: a store with more finishes the next one. */
const MAX_BATCHES = 100;
const SWEEP_LIMIT = 500;

@Injectable()
export class PaymentNightlyProcessor extends SteppedTenantJobProcessor<
  typeof paymentNightlyJob.data
> {
  readonly job = paymentNightlyJob;
  readonly #sessions: PaymentSessions;
  readonly #notifications: PaymentNotifications;
  readonly #queue: JobQueue;

  constructor(
    @Inject(PaymentSessions) sessions: PaymentSessions,
    @Inject(PaymentNotifications) notifications: PaymentNotifications,
    @Inject(PAYMENTS_QUEUE) queue: JobQueue,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#sessions = sessions;
    this.#notifications = notifications;
    this.#queue = queue;
  }

  protected async processSteps(
    _data: z.output<typeof paymentNightlyJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
    { jobId }: JobContext,
  ): Promise<{ readonly deleted: number; readonly checked: number }> {
    let deleted = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const count = await inStore(() => this.#notifications.purge());
      deleted += count;
      if (count < NOTIFICATION_PURGE_BATCH) break;
    }
    const overdue = await inStore(() => this.#sessions.overdue(SWEEP_LIMIT));
    for (const sessionId of overdue) {
      await enqueueTenantJob(
        this.#queue,
        { context: store },
        paymentCheckJob,
        { sessionId },
        { jobId: `payment-sweep-${sessionId}-${jobId}` },
      );
    }
    return { deleted, checked: overdue.length };
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class PaymentNightlyScheduleProcessor implements JobProcessor<
  typeof paymentNightlyScheduleJob
> {
  readonly job = paymentNightlyScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(PAYMENTS_SCHEDULED_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One round per store, identified by the store and the day: a retry enqueues none twice. */
  async process(
    _payload: unknown,
    context: { readonly jobId: string },
  ): Promise<{ stores: number }> {
    const day = this.#clock.now().toISOString().slice(0, 10);
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          this.#queue,
          {
            context: { storeId, actor: { kind: 'job', job: this.job.name, jobId: context.jobId } },
          },
          paymentNightlyJob,
          {},
          { jobId: `payment-nightly-${storeId}-${day}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
