// The worker process's job runner: one BullMQ worker per queue that has processors, dispatching
// each job by name to its processor after validating the payload. Each job runs in the trace its
// producer started and carries its identifiers on every log line; its final failure is reported
// to error tracking. On shutdown it drains: it stops taking jobs and waits for the active ones.
import { performance } from 'node:perf_hooks';

import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { isSpanContextValid, metrics, trace } from '@opentelemetry/api';
import { formatIssuePath } from '@sb/contracts';
import { type Clock, invariant } from '@sb/core';
import { type ErrorReporter, NO_ERROR_REPORTER } from '@sb/telemetry';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { z } from 'zod';

import type { ApiEnv } from '../../env.ts';
import { currentCorrelation, runWithCorrelation } from '../correlation.ts';
import { observeQueues } from '../telemetry/queue-metrics.ts';
import { queueTelemetry } from '../telemetry/queue-telemetry.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, JOB_PROCESSORS, LOGGER } from '../tokens.ts';
import { type JobDefinition, QUEUE_PREFIX, queueConnection, type QueueName } from './job.ts';

export interface JobContext {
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
  readonly opts?: { readonly attempts?: number | undefined } | undefined;
}

/** The trace and span of the job's processing, when there is one. */
function activeTraceIds(): { traceId?: string; spanId?: string } {
  const spanContext = trace.getActiveSpan()?.spanContext();
  return spanContext !== undefined && isSpanContextValid(spanContext)
    ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
    : {};
}

/**
 * Dispatches jobs to their processors. A job without a processor, or with an invalid payload,
 * fails without retries: retrying cannot fix it. A failure that will not be retried is reported.
 */
export function createJobDispatcher(
  processors: readonly JobProcessor[],
  logger: Logger,
  errors: ErrorReporter = NO_ERROR_REPORTER,
): (job: QueuedJob) => Promise<unknown> {
  const byName = new Map<string, JobProcessor>();
  for (const processor of processors) {
    invariant(!byName.has(processor.job.name), `Two processors handle ${processor.job.name}`);
    byName.set(processor.job.name, processor);
  }

  async function run(job: QueuedJob, jobId: string, attempt: number): Promise<unknown> {
    const processor = byName.get(job.name);
    if (processor === undefined) throw new UnrecoverableError(`No processor handles ${job.name}`);
    const payload = processor.job.payload.safeParse(job.data);
    if (!payload.success) {
      const paths = payload.error.issues.map((issue) => formatIssuePath(issue.path) || '(payload)');
      throw new UnrecoverableError(`Invalid payload for ${job.name} at ${paths.join(', ')}`);
    }
    const started = performance.now();
    const result = await processor.process(payload.data, { jobId, attempt });
    logger.info(
      {
        event: 'job.completed',
        job: job.name,
        durationMs: Math.round(performance.now() - started),
      },
      'Job completed',
    );
    return result;
  }

  return (job) => {
    const jobId = job.id ?? 'unknown';
    const attempt = job.attemptsMade + 1;
    return runWithCorrelation({ jobId, queue: job.queueName, ...activeTraceIds() }, async () => {
      try {
        return await run(job, jobId, attempt);
      } catch (error) {
        const final = error instanceof UnrecoverableError || attempt >= (job.opts?.attempts ?? 1);
        if (final) {
          const correlation = currentCorrelation();
          errors.report(error, {
            tags: {
              queue: job.queueName,
              job: job.name,
              jobId,
              attempt,
              storeId: correlation.storeId,
            },
            traceId: correlation.traceId,
            spanId: correlation.spanId,
          });
        }
        throw error;
      }
    });
  };
}

/**
 * Logs the first error of an outage and its end (the worker's connection is ready again), not
 * every reconnection attempt in between: while Valkey is unreachable, a BullMQ worker reports an
 * error about once a second.
 */
export function outageReporter(
  logger: Logger,
  queue: string,
): { readonly onError: (error: Error) => void; readonly onReady: () => void } {
  let suppressed: number | undefined;
  return {
    onError: (error) => {
      if (suppressed !== undefined) {
        suppressed += 1;
        return;
      }
      suppressed = 0;
      logger.error({ event: 'worker.error', queue, err: error }, 'Worker error');
    },
    onReady: () => {
      if (suppressed === undefined) return;
      logger.info(
        { event: 'worker.recovered', queue, suppressedErrors: suppressed },
        'Worker connected again',
      );
      suppressed = undefined;
    },
  };
}

@Injectable()
export class WorkerHost implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #processors: readonly JobProcessor[];
  readonly #env: ApiEnv;
  readonly #logger: Logger;
  readonly #errors: ErrorReporter;
  readonly #clock: Clock;
  readonly #workers: Worker[] = [];
  readonly #connections: Redis[] = [];
  readonly #observedQueues: Queue[] = [];
  #stopObserving: () => void = () => undefined;

  constructor(
    @Inject(JOB_PROCESSORS) processors: readonly JobProcessor[],
    @Inject(API_ENV) env: ApiEnv,
    @Inject(LOGGER) logger: Logger,
    @Inject(ERROR_REPORTER) errors: ErrorReporter,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#processors = processors;
    this.#env = env;
    this.#logger = logger;
    this.#errors = errors;
    this.#clock = clock;
  }

  onApplicationBootstrap(): void {
    const byQueue = new Map<QueueName, JobProcessor[]>();
    for (const processor of this.#processors) {
      byQueue.set(processor.job.queue, [...(byQueue.get(processor.job.queue) ?? []), processor]);
    }
    for (const [queue, processors] of byQueue) {
      const dispatch = createJobDispatcher(processors, this.#logger, this.#errors);
      // The worker's connection is opened here, not by BullMQ, so that its reconnection is seen:
      // a BullMQ worker reports connection errors but not that it is connected again.
      const { url, ...options } = queueConnection(this.#env, `sb-worker-${queue}`);
      const connection = new Redis(url, options);
      const outage = outageReporter(this.#logger, queue);
      connection.on('ready', outage.onReady);
      this.#connections.push(connection);
      const worker = new Worker(queue, dispatch, {
        connection,
        prefix: QUEUE_PREFIX,
        concurrency: this.#env.WORKER_CONCURRENCY,
        telemetry: queueTelemetry(),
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
      worker.on('error', outage.onError);
      this.#workers.push(worker);
      this.#observedQueues.push(
        new Queue(queue, {
          connection: queueConnection(this.#env, `sb-metrics-${queue}`),
          prefix: QUEUE_PREFIX,
        }),
      );
    }
    this.#stopObserving = observeQueues(
      metrics.getMeter('@sb/api'),
      this.#observedQueues,
      this.#clock,
      (queue, error) => {
        this.#logger.debug(
          { event: 'queue.metrics_unavailable', queue, err: error },
          'Queue metrics could not be read',
        );
      },
    );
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
    this.#stopObserving();
    await Promise.all(this.#workers.map((worker) => worker.close()));
    await Promise.all(this.#observedQueues.map((queue) => queue.close()));
    // BullMQ leaves a connection it was given open: it is the host's to close.
    await Promise.all(
      this.#connections.map(async (connection) => {
        if (connection.status === 'ready') await connection.quit();
        else connection.disconnect();
      }),
    );
    this.#logger.info({ event: 'worker.drained' }, 'No job is running');
  }
}
