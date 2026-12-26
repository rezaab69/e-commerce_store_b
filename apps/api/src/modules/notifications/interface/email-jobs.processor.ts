// The worker side of the notifications module (P4-WP10; system architecture §10.2): the emails of the
// log and those with a sign-in code, the mailbox of returned email, and the nightly deletion of each
// store's old log.
import type { Clock, Uuid } from '@sb/core';
import type { Logger } from 'pino';
import type { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { DEFAULT_JOB_OPTIONS, type JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobContext, JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { ContactMessages } from '../../content/index.ts';
import { signInCodeEmailJob } from '../../customers/index.ts';
import type { StoreDirectory } from '../../tenancy/index.ts';
import type { DeliverEmails, DeliveryOutcome } from '../application/delivering.ts';
import { type ManageNotifications, RETENTION_BATCH } from '../application/managing.ts';
import type { EmailLog } from '../application/ports.ts';
import { readReport } from '../domain/mail-report.ts';
import type { ReturnedMail } from '../infrastructure/imap-mailbox.ts';
import {
  emailLogCleanupJob,
  emailLogCleanupScheduleJob,
  NOTIFICATION_ATTEMPTS,
  notificationJob,
  returnedEmailJob,
} from '../infrastructure/notification-jobs.ts';

interface Steps {
  readonly store: StoreContext;
  readonly inStore: StoreStep;
}

/** How often, and how long, a job waits for the unit of work that logged its email. */
const WAITS_FOR_COMMIT = 5;
const WAIT_FOR_COMMIT_MS = 1_000;

export class NotificationProcessor extends SteppedTenantJobProcessor<typeof notificationJob.data> {
  readonly job = notificationJob;
  readonly #deliver: DeliverEmails;
  readonly #clock: Clock;

  constructor(deliver: DeliverEmails, units: UnitOfWork, clock: Clock) {
    super(units);
    this.#deliver = deliver;
    this.#clock = clock;
  }

  protected async processSteps(
    { emailId }: z.output<typeof notificationJob.data>,
    { store: { storeId }, inStore }: Steps,
    { attempt, deferrals, retryLater }: JobContext,
  ): Promise<{ readonly outcome: DeliveryOutcome['kind'] }> {
    const outcome = await this.#deliver.deliver(
      { storeId, inStore },
      // Verified boundary: the job's schema checked that the identifier is a UUID.
      emailId as Uuid,
      attempt >= NOTIFICATION_ATTEMPTS,
    );
    if (outcome.kind === 'missing' && deferrals < WAITS_FOR_COMMIT) {
      return retryLater(WAIT_FOR_COMMIT_MS);
    }
    if (outcome.kind === 'busy') return retryLater(waitOf(outcome.until, this.#clock));
    return { outcome: outcome.kind };
  }
}

/** Until the other worker's time is up. */
function waitOf(until: Date, clock: Clock): number {
  return Math.max(1_000, until.getTime() - clock.now().getTime());
}

export class SignInCodeEmailProcessor extends SteppedTenantJobProcessor<
  typeof signInCodeEmailJob.data
> {
  readonly job = signInCodeEmailJob;
  readonly #deliver: DeliverEmails;
  readonly #clock: Clock;

  constructor(deliver: DeliverEmails, units: UnitOfWork, clock: Clock) {
    super(units);
    this.#deliver = deliver;
    this.#clock = clock;
  }

  protected async processSteps(
    { codeId }: z.output<typeof signInCodeEmailJob.data>,
    { store: { storeId }, inStore }: Steps,
    { attempt, retryLater }: JobContext,
  ): Promise<{ readonly outcome: DeliveryOutcome['kind'] }> {
    const outcome = await this.#deliver.deliverCode(
      { storeId, inStore },
      codeId as Uuid,
      attempt >= DEFAULT_JOB_OPTIONS.attempts,
    );
    if (outcome.kind === 'busy') return retryLater(waitOf(outcome.until, this.#clock));
    return { outcome: outcome.kind };
  }
}

/** Reads what mail servers sent back about earlier emails (P4.10.4). */
export class ReturnedEmailProcessor implements JobProcessor<typeof returnedEmailJob> {
  readonly job = returnedEmailJob;
  readonly #mailbox: ReturnedMail | null;
  readonly #emails: () => Pick<EmailLog, 'returned'>;
  readonly #units: Pick<UnitOfWork, 'run'>;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(
    mailbox: ReturnedMail | null,
    emails: () => Pick<EmailLog, 'returned'>,
    units: Pick<UnitOfWork, 'run'>,
    clock: Clock,
    logger: Logger,
  ) {
    this.#mailbox = mailbox;
    this.#emails = emails;
    this.#units = units;
    this.#clock = clock;
    this.#logger = logger;
  }

  async process(
    _payload: unknown,
    { jobId }: Pick<JobContext, 'jobId'>,
  ): Promise<{ readonly read: number; readonly returned: number }> {
    if (this.#mailbox === null) return { read: 0, returned: 0 };
    let returned = 0;
    const read = await this.#mailbox.read(async (report) => {
      const outcome = readReport(report);
      if (outcome.kind !== 'returned') return outcome.kind === 'ignored';
      const { storeId, messageId, status, error } = outcome.mail;
      const actor = { kind: 'job', job: this.job.name, jobId } as const;
      const found = await this.#units.run({ storeId, actor }, () =>
        this.#emails().returned(messageId, status, error?.slice(0, 500) ?? null, this.#clock.now()),
      );
      if (found) returned += 1;
      return found;
    });
    if (read > 0) {
      this.#logger.info(
        { event: 'notifications.returned_email_read', read, returned },
        'Returned email was read',
      );
    }
    return { read, returned };
  }
}

/** Batches per job: a store with more to delete finishes the next night. */
const MAX_BATCHES = 100;

export class EmailLogCleanupProcessor extends SteppedTenantJobProcessor<
  typeof emailLogCleanupJob.data
> {
  readonly job = emailLogCleanupJob;
  readonly #notifications: Pick<ManageNotifications, 'deleteOld'>;
  readonly #messages: Pick<ContactMessages, 'deleteOld'>;

  constructor(
    notifications: Pick<ManageNotifications, 'deleteOld'>,
    messages: Pick<ContactMessages, 'deleteOld'>,
    units: UnitOfWork,
  ) {
    super(units);
    this.#notifications = notifications;
    this.#messages = messages;
  }

  protected async processSteps(
    _data: z.output<typeof emailLogCleanupJob.data>,
    { inStore }: Steps,
  ): Promise<{ readonly batches: number }> {
    // The contact form's messages go with them: they are few, being limited by the hour.
    await inStore(() => this.#messages.deleteOld());
    for (let batch = 1; batch <= MAX_BATCHES; batch += 1) {
      const deleted = await inStore(() => this.#notifications.deleteOld());
      if (deleted < RETENTION_BATCH) return { batches: batch };
    }
    return { batches: MAX_BATCHES };
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

export class EmailLogCleanupScheduleProcessor implements JobProcessor<
  typeof emailLogCleanupScheduleJob
> {
  readonly job = emailLogCleanupScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(stores: Pick<StoreDirectory, 'storeIdsAfter'>, queue: JobQueue, clock: Clock) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One cleanup job per store, identified by the store and the day: a retry enqueues none twice. */
  async process(
    _payload: unknown,
    { jobId }: Pick<JobContext, 'jobId'>,
  ): Promise<{ readonly stores: number }> {
    const day = this.#clock.now().toISOString().slice(0, 10);
    const actor = { kind: 'job', job: this.job.name, jobId } as const;
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          this.#queue,
          { context: { storeId, actor } },
          emailLogCleanupJob,
          {},
          { jobId: `email-log-cleanup-${storeId}-${day}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
