// The worker side of the customers module (P4-WP3; system architecture §10.2): the email with a
// sign-in code, and the nightly deletion of each store's ended codes and sessions, in batches, each
// in a unit of work of its own.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, Uuid } from '@sb/core';
import type { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import {
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
} from '../../../runtime/queue/tenant-job.ts';
import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import type { SignInCodeSender } from '../application/ports.ts';
import { RETENTION_BATCH, SignInUseCases } from '../application/sign-in.ts';
import { CUSTOMERS_SCHEDULED_QUEUE, SIGN_IN_CODE_SENDER } from '../customers.tokens.ts';
import {
  signInCleanupJob,
  signInCleanupScheduleJob,
  signInCodeEmailJob,
} from '../infrastructure/customer-jobs.ts';

@Injectable()
export class SignInCodeEmailProcessor extends SteppedTenantJobProcessor<
  typeof signInCodeEmailJob.data
> {
  readonly job = signInCodeEmailJob;
  readonly #signIn: SignInUseCases;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;
  readonly #sender: SignInCodeSender;

  constructor(
    @Inject(SignInUseCases) signIn: SignInUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
    @Inject(SIGN_IN_CODE_SENDER) sender: SignInCodeSender,
  ) {
    super(units);
    this.#signIn = signIn;
    this.#stores = stores;
    this.#sender = sender;
  }

  protected async processSteps(
    { codeId }: z.output<typeof signInCodeEmailJob.data>,
    { store, inStore }: { readonly store: StoreContext; readonly inStore: StoreStep },
  ): Promise<{ readonly outcome: 'sent' | 'skipped' }> {
    const profile = await this.#stores.publicStore(store.storeId);
    if (profile === null) return { outcome: 'skipped' };
    // Verified boundary: the job's schema checked that the identifier is a UUID.
    const issued = await inStore(() => this.#signIn.issueCode(codeId as Uuid));
    if (issued === null) return { outcome: 'skipped' };
    await this.#sender.send({
      to: issued.email,
      code: issued.code,
      storeName: profile.name,
      locale: issued.locale ?? profile.defaultLocale,
    });
    return { outcome: 'sent' };
  }
}

/** Batches per job: a store with more to delete finishes the next night. */
const MAX_BATCHES = 100;

@Injectable()
export class SignInCleanupProcessor extends SteppedTenantJobProcessor<
  typeof signInCleanupJob.data
> {
  readonly job = signInCleanupJob;
  readonly #signIn: SignInUseCases;

  constructor(
    @Inject(SignInUseCases) signIn: SignInUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    super(units);
    this.#signIn = signIn;
  }

  protected async processSteps(
    _data: z.output<typeof signInCleanupJob.data>,
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<{ readonly batches: number }> {
    for (let batch = 1; batch <= MAX_BATCHES; batch += 1) {
      const deleted = await inStore(() => this.#signIn.deleteEnded());
      if (deleted < RETENTION_BATCH) return { batches: batch };
    }
    return { batches: MAX_BATCHES };
  }
}

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

@Injectable()
export class SignInCleanupScheduleProcessor implements JobProcessor<
  typeof signInCleanupScheduleJob
> {
  readonly job = signInCleanupScheduleJob;
  readonly #stores: Pick<StoreDirectory, 'storeIdsAfter'>;
  readonly #queue: JobQueue;
  readonly #clock: Clock;

  constructor(
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'storeIdsAfter'>,
    @Inject(CUSTOMERS_SCHEDULED_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#stores = stores;
    this.#queue = queue;
    this.#clock = clock;
  }

  /** One cleanup job per store, identified by the store and the day: a retry enqueues none twice. */
  async process(
    _payload: unknown,
    context: { readonly jobId: string },
  ): Promise<{ stores: number }> {
    const day = this.#clock.now().toISOString().slice(0, 10);
    const actor = { kind: 'job', job: this.job.name, jobId: context.jobId } as const;
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await this.#stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        const jobId = `customer-sign-in-cleanup-${storeId}-${day}`;
        await enqueueTenantJob(
          this.#queue,
          { context: { storeId, actor } },
          signInCleanupJob,
          {},
          { jobId },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
