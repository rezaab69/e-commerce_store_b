// Running a bulk job in the worker (P2.7.1). A job is claimed under a lock of the store's claims,
// so that at most two of a store's jobs run at once; a job over the cap is tried again later. A
// running job records how far it got in the same unit of work as what it wrote, so a job whose
// worker stopped resumes where it was. Between units it checks whether it was asked to stop. A
// job ends `succeeded` even when some rows failed: their problems are in the error report.
import type { Uuid } from '@sb/core';

import { jobFileKey, writeErrorReport } from './files.ts';
import type {
  BulkDependencies,
  BulkFailure,
  BulkJobChanges,
  BulkJobRecord,
  BulkJobStatus,
  BulkProgress,
  InStore,
  RowIssue,
} from './ports.ts';
import { EMPTY_SUMMARY } from './ports.ts';

/** At most this many of a store's jobs run at once. */
const RUNNING_PER_STORE = 2;

/** A job over the store's cap is tried again after this. */
const RETRY_DELAY_MS = 15_000;

/** The job was asked to stop. */
class Cancelled extends Error {
  constructor() {
    super('The job was cancelled');
    this.name = 'Cancelled';
  }
}

/** The job cannot go on, for `reason`; `issue` says more in the error report. */
export class JobFailed extends Error {
  readonly reason: BulkFailure;
  readonly issue: RowIssue | null;

  constructor(reason: BulkFailure, issue: RowIssue | null = null) {
    super(`The job failed: ${reason}`);
    this.name = 'JobFailed';
    this.reason = reason;
    this.issue = issue;
  }
}

class RolledBack<T> extends Error {
  readonly value: T;

  constructor(value: T) {
    super('Rolled back on purpose');
    this.value = value;
  }
}

/** Runs `fn` in a unit of work that is then rolled back: a dry run changes nothing. */
export async function rolledBack<T>(inStore: InStore, fn: () => Promise<T>): Promise<T> {
  try {
    await inStore(async () => {
      throw new RolledBack(await fn());
    });
  } catch (error) {
    if (error instanceof RolledBack) return (error as RolledBack<T>).value;
    throw error;
  }
  throw new Error('The unit of work was not rolled back');
}

/** A job as a runner sees it. */
export class RunningJob {
  readonly deps: BulkDependencies;
  readonly storeId: Uuid;
  readonly inStore: InStore;
  #job: BulkJobRecord;

  constructor(deps: BulkDependencies, storeId: Uuid, inStore: InStore, job: BulkJobRecord) {
    this.deps = deps;
    this.storeId = storeId;
    this.inStore = inStore;
    this.#job = job;
  }

  get job(): BulkJobRecord {
    return this.#job;
  }

  /** In the open unit: records progress, with whatever the unit also wrote. */
  async advanceInUnit(progress: BulkProgress): Promise<void> {
    this.#job = await this.deps.jobs().advance(this.#job.id, progress, this.deps.clock.now());
  }

  /** In a unit of its own: records progress. */
  async advance(progress: BulkProgress): Promise<void> {
    await this.inStore(() => this.advanceInUnit(progress));
    this.stopIfAsked();
  }

  /** Between units: stops when the job was asked to. */
  stopIfAsked(): void {
    if (this.#job.cancelRequestedAt !== null) throw new Cancelled();
  }

  async update(changes: BulkJobChanges): Promise<void> {
    this.#job = await this.inStore(() =>
      this.deps.jobs().update(this.#job.id, changes, this.deps.clock.now()),
    );
  }
}

export interface JobRunner {
  run(running: RunningJob): Promise<void>;
}

export type RunOutcome = 'skipped' | 'deferred' | BulkJobStatus;

type Claim =
  | { readonly kind: 'skip' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'run'; readonly job: BulkJobRecord };

export class RunBulkJob {
  readonly #deps: BulkDependencies;
  readonly #runners: Readonly<Record<BulkJobRecord['kind'], JobRunner>>;

  constructor(deps: BulkDependencies, runners: Readonly<Record<BulkJobRecord['kind'], JobRunner>>) {
    this.#deps = deps;
    this.#runners = runners;
  }

  async execute(storeId: Uuid, jobId: Uuid, inStore: InStore): Promise<RunOutcome> {
    const claim = await inStore(() => this.#claim(jobId));
    if (claim.kind === 'skip') return 'skipped';
    if (claim.kind === 'busy') {
      await this.#deps.queue.runLater(storeId, jobId, RETRY_DELAY_MS);
      return 'deferred';
    }
    const running = new RunningJob(this.#deps, storeId, inStore, claim.job);
    try {
      running.stopIfAsked();
      await this.#runners[claim.job.kind].run(running);
      return await this.#finish(running, 'succeeded', null);
    } catch (error) {
      if (error instanceof Cancelled) return this.#finish(running, 'cancelled', null);
      if (error instanceof JobFailed) {
        if (error.issue !== null) {
          const { issue } = error;
          await running.inStore(() =>
            running.advanceInUnit({
              current: running.job.progressCurrent,
              summary: EMPTY_SUMMARY,
              issues: [issue],
            }),
          );
        }
        return this.#finish(running, 'failed', error.reason);
      }
      throw error;
    }
  }

  async #claim(jobId: Uuid): Promise<Claim> {
    const jobs = this.#deps.jobs();
    await jobs.lockClaims();
    const job = await jobs.lock(jobId);
    if (job === null) return { kind: 'skip' };
    // A running job whose worker stopped: it resumes.
    if (job.status === 'running') return { kind: 'run', job };
    if (job.status !== 'queued') return { kind: 'skip' };
    if ((await jobs.runningCount()) >= RUNNING_PER_STORE) return { kind: 'busy' };
    const now = this.#deps.clock.now();
    return {
      kind: 'run',
      job: await jobs.update(jobId, { status: 'running', startedAt: now }, now),
    };
  }

  /** Writes the error report, if there are issues, and ends the job. */
  async #finish(
    running: RunningJob,
    status: 'succeeded' | 'failed' | 'cancelled',
    failureReason: BulkFailure | null,
  ): Promise<BulkJobStatus> {
    const { job } = running;
    const issues = await running.inStore(() => this.#deps.jobs().issues(job.id));
    let errorReportKey: string | null = null;
    if (issues.length > 0) {
      errorReportKey = jobFileKey(running.storeId, job.id, 'errors');
      await writeErrorReport(this.#deps.files.writer(errorReportKey), issues);
    }
    const now = this.#deps.clock.now();
    await running.update({ status, failureReason, errorReportKey, finishedAt: now });
    return status;
  }
}
