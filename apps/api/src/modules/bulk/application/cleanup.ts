// The nightly cleanup of a store's bulk jobs (P2.7.1; security §9): a job and its files are kept
// 7 days after it was created, then deleted, files first. A running job that has not moved for an
// hour lost its worker for good: it ends `failed`. A job queued for an hour is enqueued again, in
// case Valkey did not take it: running a job twice is harmless, as its claim decides.
import type { Uuid } from '@sb/core';

import type { BulkDependencies, InStore } from './ports.ts';

const RETENTION_DAYS = 7;
const STALLED_MS = 60 * 60 * 1_000;
const BATCH = 100;

export interface BulkCleanupResult {
  readonly removed: number;
  readonly stalled: number;
  readonly requeued: number;
}

export class CleanUpBulkJobs {
  readonly #deps: BulkDependencies;

  constructor(deps: BulkDependencies) {
    this.#deps = deps;
  }

  async execute(storeId: Uuid, inStore: InStore): Promise<BulkCleanupResult> {
    const now = this.#deps.clock.now();
    const waiting = await inStore(() =>
      this.#deps.jobs().queuedSince(new Date(now.getTime() - STALLED_MS)),
    );
    for (const job of waiting) await this.#deps.queue.runLater(storeId, job.id, 0);
    const stalled = await inStore(async () => {
      const jobs = this.#deps.jobs();
      const found = await jobs.stalledSince(new Date(now.getTime() - STALLED_MS));
      for (const job of found) {
        await jobs.update(
          job.id,
          { status: 'failed', failureReason: 'internal_error', finishedAt: now },
          now,
        );
      }
      return found.length;
    });

    const before = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1_000);
    let removed = 0;
    for (;;) {
      const expired = await inStore(() => this.#deps.jobs().createdBefore(before, BATCH));
      if (expired.length === 0) break;
      const keys = expired.flatMap(({ inputKey, resultKey, errorReportKey }) =>
        [inputKey, resultKey, errorReportKey].filter((key): key is string => key !== null),
      );
      await this.#deps.files.remove(keys);
      const ids: Uuid[] = expired.map(({ id }) => id);
      await inStore(() => this.#deps.jobs().removeAll(ids));
      removed += ids.length;
      if (expired.length < BATCH) break;
    }
    return { removed, stalled, requeued: waiting.length };
  }
}
