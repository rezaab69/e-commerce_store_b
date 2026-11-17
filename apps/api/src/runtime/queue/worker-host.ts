// The worker process's job runner: one BullMQ worker per queue that has processors, dispatching
// each job by name to its processor after validating the payload. On shutdown it drains: it stops
// taking jobs and waits for the active ones to finish.
import { performance } from 'node:perf_hooks';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { formatIssuePath } from '@sb/contracts';
import { invariant } from '@sb/core';
import { UnrecoverableError, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { z } from 'zod';

import type { ApiEnv } from '../../env.ts';
import { runWithCorrelation } from '../correlation.ts';
import { API_ENV, JOB_PROCESSORS, LOGGER } from '../tokens.ts';
import { type JobDefinition, QUEUE_PREFIX, queueConnection, type QueueName } from './job.ts';

interface JobContext {
  readonly jobId: string;
  /** 1 on the first run, 2 on the first retry, and so on. */
  readonly attempt: number;
}

/** Handles one kind of job. It must be idempotent: a job can run more than once. */
export interface JobProcessor<J extends JobDefinition = JobDefinition> {
  readonly job: J;
  process(payload: z.output<J['payload']>, context: JobContext): Promise<unknown>;
}

/** The part of a BullMQ job the dispatcher reads. */
export interface QueuedJob {
  readonly id?: string | undefined;
  readonly name: string;
  readonly data: unknown;
  readonly queueName: string;
  readonly attemptsMade: number;
}

/**
 * Dispatches jobs to their processors. A job without a processor, or with an invalid payload,
 * fails without retries: retrying cannot fix it.
 */
export function createJobDispatcher(
  processors: readonly JobProcessor[],
  logger: Logger,
): (job: QueuedJob) => Promise<unknown> {
  const byName = new Map<string, JobProcessor>();
  for (const processor of processors) {
    invariant(!byName.has(processor.job.name), `Two processors handle ${processor.job.name}`);
    byName.set(processor.job.name, processor);
  }

  return async (job) => {
    const processor = byName.get(job.name);
    if (processor === undefined) throw new UnrecoverableError(`No processor handles ${job.name}`);
    const payload = processor.job.payload.safeParse(job.data);
    if (!payload.success) {
      const paths = payload.error.issues.map((issue) => formatIssuePath(issue.path) || '(payload)');
      throw new UnrecoverableError(`Invalid payload for ${job.name} at ${paths.join(', ')}`);
    }
    const jobId = job.id ?? 'unknown';
    return runWithCorrelation({ jobId, queue: job.queueName }, async () => {
      const started = performance.now();
      const result = await processor.process(payload.data, {
        jobId,
        attempt: job.attemptsMade + 1,
      });
      logger.info(
        {
          event: 'job.completed',
          job: job.name,
          durationMs: Math.round(performance.now() - started),
        },
        'Job completed',
      );
      return result;
    });
  };
}

@Injectable()
export class WorkerHost implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #processors: readonly JobProcessor[];
  readonly #env: ApiEnv;
  readonly #logger: Logger;
  readonly #workers: Worker[] = [];

  constructor(
    @Inject(JOB_PROCESSORS) processors: readonly JobProcessor[],
    @Inject(API_ENV) env: ApiEnv,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#processors = processors;
    this.#env = env;
    this.#logger = logger;
  }

  onApplicationBootstrap(): void {
    const byQueue = new Map<QueueName, JobProcessor[]>();
    for (const processor of this.#processors) {
      byQueue.set(processor.job.queue, [...(byQueue.get(processor.job.queue) ?? []), processor]);
    }
    for (const [queue, processors] of byQueue) {
      const dispatch = createJobDispatcher(processors, this.#logger);
      const worker = new Worker(queue, dispatch, {
        connection: queueConnection(this.#env, `sb-worker-${queue}`),
        prefix: QUEUE_PREFIX,
        concurrency: this.#env.WORKER_CONCURRENCY,
      });
      worker.on('failed', (job, error) => {
        this.#logger.warn(
          {
            event: 'job.failed',
            queue,
            jobId: job?.id,
            job: job?.name,
            attempt: job?.attemptsMade,
            err: error,
          },
          'Job failed',
        );
      });
      worker.on('error', (error) => {
        this.#logger.error({ event: 'worker.error', queue, err: error }, 'Worker error');
      });
      this.#workers.push(worker);
    }
    this.#logger.info(
      {
        event: 'worker.started',
        queues: [...byQueue.keys()],
        concurrency: this.#env.WORKER_CONCURRENCY,
      },
      'Processing jobs',
    );
  }

  /** NestJS calls this first when the application closes: finish the active jobs, take no more. */
  async onModuleDestroy(): Promise<void> {
    this.#logger.info({ event: 'worker.draining' }, 'Finishing the active jobs');
    await Promise.all(this.#workers.map((worker) => worker.close()));
    this.#logger.info({ event: 'worker.drained' }, 'No job is running');
  }
}
