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
import { type Clock, invariant, systemClock } from '@sb/core';
import { type ErrorReporter, NO_ERROR_REPORTER } from '@sb/telemetry';
import { DelayedError, type JobsOptions, Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { z } from 'zod';

import type { ApiEnv } from '../../env.ts';
import { currentCorrelation, runWithCorrelation } from '../correlation.ts';
import { observeQueues } from '../telemetry/queue-metrics.ts';
import { queueTelemetry } from '../telemetry/queue-telemetry.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, JOB_PROCESSORS, LOGGER } from '../tokens.ts';
import { DEAD_LETTER_QUEUE, DeadLetters } from './dead-letters.ts';
import {
  DEFAULT_JOB_OPTIONS,
  type JobDefinition,
  producerQueueOptions,
  QUEUE_GLOBAL_CONCURRENCY,
  QUEUE_PREFIX,
  queueConnection,
  type QueueName,
} from './job.ts';

export interface JobContext {
  readonly jobId: string;
  /** 1 on the first run, 2 on the first retry, and so on. */
  readonly attempt: number;
  /** How many times the job put itself off with `retryLater`. */
  readonly deferrals: number;
  /**
   * Puts the job off for `delayMs` without spending an attempt, for a job that must wait for
   * another, and ends this run. Await it, or return it.
   */
  readonly retryLater: (delayMs: number) => Promise<never>;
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
  /** Every activation counts, a deferral too; `attemptsMade` counts only failures. */
  readonly attemptsStarted?: number | undefined;
  readonly opts?: { readonly attempts?: number | undefined } | undefined;
  moveToDelayed?(timestamp: number, token?: string): Promise<void>;
}

/** A job that failed for good: no retry is left, or retrying cannot help. */
export type FinalFailureHandler = (job: QueuedJob, error: unknown) => Promise<void>;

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
  onFinalFailure: FinalFailureHandler = () => Promise.resolve(),
  clock: Clock = systemClock,
): (job: QueuedJob, token?: string) => Promise<unknown> {
  const byName = new Map<string, JobProcessor>();
  for (const processor of processors) {
    invariant(!byName.has(processor.job.name), `Two processors handle ${processor.job.name}`);
    byName.set(processor.job.name, processor);
  }

  async function run(
    job: QueuedJob,
    jobId: string,
    attempt: number,
    token: string | undefined,
  ): Promise<unknown> {
    const processor = byName.get(job.name);
    if (processor === undefined) throw new UnrecoverableError(`No processor handles ${job.name}`);
    const payload = processor.job.payload.safeParse(job.data);
    if (!payload.success) {
      const paths = payload.error.issues.map((issue) => formatIssuePath(issue.path) || '(payload)');
      throw new UnrecoverableError(`Invalid payload for ${job.name} at ${paths.join(', ')}`);
    }
    const started = performance.now();
    const result = await processor.process(payload.data, {
      jobId,
      attempt,
      deferrals: Math.max(0, (job.attemptsStarted ?? attempt) - job.attemptsMade - 1),
      retryLater: async (delayMs) => {
        invariant(job.moveToDelayed !== undefined, `${job.name} cannot be put off`);
        await job.moveToDelayed(clock.now().getTime() + delayMs, token);
        throw new DelayedError();
      },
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
  }

  return (job, token) => {
    const jobId = job.id ?? 'unknown';
    const attempt = job.attemptsMade + 1;
    return runWithCorrelation({ jobId, queue: job.queueName, ...activeTraceIds() }, async () => {
      try {
        return await run(job, jobId, attempt, token);
      } catch (error) {
        // Put off on purpose: not a failure, and no attempt was spent.
        if (error instanceof DelayedError) throw error;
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
          try {
            await onFinalFailure(job, error);
          } catch (deadLetterError) {
            logger.error(
              { event: 'job.dead_letter_failed', job: job.name, err: deadLetterError },
              'The failed job could not be kept as a dead letter',
            );
          }
        }
        throw error;
      }
    });
  };
}

/** The part of a BullMQ `Queue` that keeps job schedulers. */
export interface SchedulerQueue {
  upsertJobScheduler(
    id: string,
    repeat: { pattern: string; tz: string },
    template: { name: string; data: object; opts: JobsOptions },
  ): Promise<unknown>;
}

/**
 * Registers the timetable of each scheduled job (`JobDefinition.schedule`), in UTC, under the job's
 * name: registering again replaces it, so every worker registers the same schedulers and BullMQ
 * keeps one of each. Returns the names of the jobs registered.
 */
export async function registerSchedules(
  processors: readonly JobProcessor[],
  queueOf: (name: QueueName) => SchedulerQueue,
  logger: Logger,
): Promise<string[]> {
  const registered: string[] = [];
  for (const { job } of processors) {
    if (job.schedule === undefined) continue;
    await queueOf(job.queue).upsertJobScheduler(
      job.name,
      { pattern: job.schedule, tz: 'UTC' },
      { name: job.name, data: {}, opts: { ...DEFAULT_JOB_OPTIONS, ...job.options } },
    );
    registered.push(job.name);
  }
  if (registered.length > 0) {
    logger.info(
      { event: 'worker.schedules_registered', jobs: registered },
      'Scheduled jobs registered',
    );
  }
  return registered;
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
  readonly #producers: Queue[] = [];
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
    const deadLetterQueue = new Queue(
      DEAD_LETTER_QUEUE,
      producerQueueOptions(this.#env, 'sb-worker-dead-letters'),
    );
    this.#producers.push(deadLetterQueue);
    const deadLetters = new DeadLetters(deadLetterQueue, () => this.#clock.now());
    for (const [queue, processors] of byQueue) {
      const dispatch = createJobDispatcher(
        processors,
        this.#logger,
        this.#errors,
        (job, error) => deadLetters.keep(job, error),
        this.#clock,
      );
      // The worker's connection is opened here, not by BullMQ, so that its reconnection is seen:
      // a BullMQ worker reports connection errors but not that it is connected again.
      const { url, ...options } = queueConnection(this.#env, `sb-worker-${queue}`);
      const connection = new Redis(url, options);
      const outage = outageReporter(this.#logger, queue);
      connection.on('ready', outage.onReady);
      this.#connections.push(connection);
      const limit = QUEUE_GLOBAL_CONCURRENCY[queue];
      const worker = new Worker(queue, dispatch, {
        connection,
        prefix: QUEUE_PREFIX,
        concurrency: Math.min(this.#env.WORKER_CONCURRENCY, limit ?? Number.POSITIVE_INFINITY),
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
      const observed = new Queue(queue, {
        connection: queueConnection(this.#env, `sb-metrics-${queue}`),
        prefix: QUEUE_PREFIX,
      });
      this.#observedQueues.push(observed);
      if (limit !== undefined) this.#limitGlobally(observed, limit);
    }
    this.#observedQueues.push(
      new Queue(DEAD_LETTER_QUEUE, {
        connection: queueConnection(this.#env, 'sb-metrics-dead-letters'),
        prefix: QUEUE_PREFIX,
      }),
    );
    this.#registerSchedules();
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

  /**
   * Limits the queue across every worker process, in the background like the schedules: the
   * worker's own concurrency already holds the limit within this process meanwhile, and Valkey
   * keeps it once set.
   */
  #limitGlobally(queue: Queue, limit: number): void {
    queue.setGlobalConcurrency(limit).catch((error: unknown) => {
      this.#logger.error(
        { event: 'worker.global_concurrency_failed', queue: queue.name, err: error },
        'The global concurrency of a queue could not be set',
      );
    });
  }

  /**
   * Registers the timetable of each scheduled job (`JobDefinition.schedule`), in the background:
   * while Valkey is unreachable the worker still starts, and registers once it is back. Every
   * worker registers the same schedulers; BullMQ keeps one of each.
   */
  #registerSchedules(): void {
    const queues = new Map<QueueName, Queue>();
    registerSchedules(
      this.#processors,
      (name) => {
        const existing = queues.get(name);
        if (existing !== undefined) return existing;
        const queue = new Queue(name, producerQueueOptions(this.#env, 'sb-worker-schedules'));
        queues.set(name, queue);
        this.#producers.push(queue);
        return queue;
      },
      this.#logger,
    ).catch((error: unknown) => {
      this.#logger.error(
        { event: 'worker.schedules_failed', err: error },
        'The scheduled jobs could not be registered',
      );
    });
  }

  /** NestJS calls this first when the application closes: finish the active jobs, take no more. */
  async onModuleDestroy(): Promise<void> {
    this.#logger.info({ event: 'worker.draining' }, 'Finishing the active jobs');
    this.#stopObserving();
    await Promise.all(this.#workers.map((worker) => worker.close()));
    await Promise.all([...this.#observedQueues, ...this.#producers].map((queue) => queue.close()));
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
