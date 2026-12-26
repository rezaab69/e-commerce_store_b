// Work that every store needs on a timetable (system architecture §10.2): the scheduled job runs
// once per tick and makes one tenant job for each store, whose identifier names the store and the
// period, so that a job tried again makes none twice. The store's work itself is a tenant job, with
// a unit of work of its own.
import type { Clock, Uuid } from '@sb/core';

import type { JobDefinition, JobQueue } from './job.ts';
import { enqueueTenantJob, type TenantJobDefinition } from './tenant-job.ts';
import type { JobContext, JobProcessor } from './worker-host.ts';

/** Stores read from the registry per page. */
const STORE_PAGE = 500;

interface StoreList {
  storeIdsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]>;
}

/** Which jobs of a period are the same: those of a day, an hour or ten minutes. */
export const PERIODS = Object.freeze({
  day: (now: Date) => now.toISOString().slice(0, 10),
  hour: (now: Date) => now.toISOString().slice(0, 13),
  tenMinutes: (now: Date) => now.toISOString().slice(0, 15).replace(':', '-'),
});

export class EveryStoreProcessor implements JobProcessor {
  readonly job: JobDefinition;
  readonly #storeJob: TenantJobDefinition;
  readonly #period: keyof typeof PERIODS;
  readonly #deps: {
    readonly stores: StoreList;
    readonly queue: JobQueue;
    readonly clock: Clock;
  };

  constructor(
    job: JobDefinition,
    storeJob: TenantJobDefinition,
    period: keyof typeof PERIODS,
    deps: { readonly stores: StoreList; readonly queue: JobQueue; readonly clock: Clock },
  ) {
    this.job = job;
    this.#storeJob = storeJob;
    this.#period = period;
    this.#deps = deps;
  }

  async process(
    _payload: unknown,
    { jobId }: Pick<JobContext, 'jobId'>,
  ): Promise<{ readonly stores: number }> {
    const { stores, queue, clock } = this.#deps;
    const period = PERIODS[this.#period](clock.now());
    const actor = { kind: 'job', job: this.job.name, jobId } as const;
    const prefix = this.#storeJob.name.replaceAll(/[._]/g, '-');
    let after: Uuid | null = null;
    let count = 0;
    for (;;) {
      const page: readonly Uuid[] = await stores.storeIdsAfter(after, STORE_PAGE);
      for (const storeId of page) {
        await enqueueTenantJob(
          queue,
          { context: { storeId, actor } },
          this.#storeJob,
          {},
          { jobId: `${prefix}-${storeId}-${period}` },
        );
      }
      count += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < STORE_PAGE) return { stores: count };
      after = last;
    }
  }
}
