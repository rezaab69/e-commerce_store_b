// The dead-letter queue (system architecture §10.3): a job that failed for good is copied here,
// with the reason, and reported to error tracking. Nothing consumes this queue: its jobs wait for
// someone to look at them with `pnpm events dead-letters`, then retry or discard them. Its size is
// observed like every queue's, so an alert can watch it.
import { type Job, Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { QUEUE_PREFIX, queueConnection } from './job.ts';

export const DEAD_LETTER_QUEUE = 'dead-letter';

/** What a dead letter keeps of the failed job (the worker's `QueuedJob` has these). */
interface FailedJob {
  readonly id?: string | undefined;
  readonly name: string;
  readonly data: unknown;
  readonly queueName: string;
  readonly attemptsMade: number;
}

export interface DeadLetter {
  readonly queue: string;
  readonly name: string;
  readonly jobId: string;
  readonly data: unknown;
  readonly reason: string;
  readonly attemptsMade: number;
  readonly failedAt: string;
}

/** The part of a BullMQ `Queue` that keeps dead letters. */
export interface DeadLetterQueue {
  add(
    name: string,
    data: DeadLetter,
    options: { jobId: string; removeOnComplete: false; removeOnFail: false },
  ): Promise<unknown>;
}

/** One dead letter per job: the same failure kept twice stays one entry. */
export function deadLetterId(queue: string, jobId: string): string {
  return `${queue}-${jobId}`;
}

export class DeadLetters {
  readonly #queue: DeadLetterQueue;
  readonly #now: () => Date;

  constructor(queue: DeadLetterQueue, now: () => Date) {
    this.#queue = queue;
    this.#now = now;
  }

  async keep(job: FailedJob, error: unknown): Promise<void> {
    const jobId = job.id ?? 'unknown';
    await this.#queue.add(
      job.name,
      {
        queue: job.queueName,
        name: job.name,
        jobId,
        data: job.data,
        reason: error instanceof Error ? error.message : String(error),
        attemptsMade: job.attemptsMade + 1,
        failedAt: this.#now().toISOString(),
      },
      { jobId: deadLetterId(job.queueName, jobId), removeOnComplete: false, removeOnFail: false },
    );
  }
}

/** For the inspection command: reads, retries and discards dead letters. */
export class DeadLetterInspector {
  readonly #env: ApiEnv;
  readonly #queue: Queue<DeadLetter>;

  constructor(env: ApiEnv) {
    this.#env = env;
    this.#queue = new Queue<DeadLetter>(DEAD_LETTER_QUEUE, {
      connection: queueConnection(env, 'sb-dead-letters'),
      prefix: QUEUE_PREFIX,
    });
  }

  /** Every dead letter, oldest first, with its identifier. */
  async list(): Promise<(DeadLetter & { readonly id: string })[]> {
    const jobs = await this.#queue.getWaiting(0, -1);
    return jobs
      .filter((job): job is Job<DeadLetter> & { id: string } => job.id !== undefined)
      .map((job) => ({ ...job.data, id: job.id }))
      .reverse();
  }

  /**
   * Runs the job again: the failed job itself when its queue still holds it, else a copy with the
   * same identifier and data. The dead letter is removed. False when there is no such dead letter.
   */
  async retry(id: string): Promise<boolean> {
    const letter = await this.#queue.getJob(id);
    if (letter === undefined) return false;
    const { queue: queueName, name, jobId, data } = letter.data;
    const queue = new Queue(queueName, {
      connection: queueConnection(this.#env, 'sb-dead-letters-retry'),
      prefix: QUEUE_PREFIX,
    });
    try {
      const failed = await queue.getJob(jobId);
      if (failed !== undefined && (await failed.getState()) === 'failed') {
        await failed.retry('failed');
      } else {
        await failed?.remove();
        await queue.add(name, data, { jobId });
      }
    } finally {
      await queue.close();
    }
    await letter.remove();
    return true;
  }

  /** Forgets a dead letter that needs no retry. False when there is no such dead letter. */
  async discard(id: string): Promise<boolean> {
    const letter = await this.#queue.getJob(id);
    if (letter === undefined) return false;
    await letter.remove();
    return true;
  }

  close(): Promise<void> {
    return this.#queue.close();
  }
}
