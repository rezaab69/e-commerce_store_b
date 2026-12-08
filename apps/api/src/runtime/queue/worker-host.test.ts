import { Writable } from 'node:stream';

import { context, metrics, trace } from '@opentelemetry/api';
import { InvariantError, manualClock } from '@sb/core';
import type { ErrorReport, ErrorReporter } from '@sb/telemetry';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { testTelemetry } from '../../../test/telemetry.ts';
import { createLogger } from '../logging/logger.ts';
import { OBSERVED_STATES, type ObservedQueue, observeQueues } from '../telemetry/queue-metrics.ts';
import { DEFAULT_JOB_OPTIONS, defineJob, enqueueJob, type JobQueue } from './job.ts';
import { SampleEchoProcessor, sampleEchoJob } from '../../test-support/echo-job.ts';
import {
  createJobDispatcher,
  type JobProcessor,
  outageReporter,
  type QueuedJob,
  registerSchedules,
  type SchedulerQueue,
} from './worker-host.ts';

function capture(): {
  lines: () => Record<string, unknown>[];
  logger: ReturnType<typeof createLogger>;
} {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  return {
    lines: () => chunks.map((line) => JSON.parse(line) as Record<string, unknown>),
    logger: createLogger({
      service: 'worker',
      level: 'info',
      environment: 'test',
      version: '0',
      destination,
    }),
  };
}

function job(name: string, data: unknown): QueuedJob {
  return { id: '42', name, data, queueName: 'sample', attemptsMade: 0 };
}

describe('createJobDispatcher', () => {
  it('runs the processor of the job with its parsed payload, and logs with the job identifier', async () => {
    const output = capture();
    const dispatch = createJobDispatcher([new SampleEchoProcessor()], output.logger);

    await expect(dispatch(job('sample.echo', { message: 'hello' }))).resolves.toEqual({
      echoed: 'hello',
    });
    expect(output.lines()[0]).toMatchObject({
      event: 'job.completed',
      job: 'sample.echo',
      jobId: '42',
      queue: 'sample',
    });
  });

  it('gives the processor the attempt number', async () => {
    const attempts: number[] = [];
    const processor: JobProcessor = {
      job: sampleEchoJob,
      process: (_payload, context) => {
        attempts.push(context.attempt);
        return Promise.resolve();
      },
    };
    const dispatch = createJobDispatcher([processor], capture().logger);

    await dispatch({ ...job('sample.echo', { message: 'x' }), attemptsMade: 2 });

    expect(attempts).toEqual([3]);
  });

  it('fails without retry a job that no processor handles', async () => {
    const dispatch = createJobDispatcher([new SampleEchoProcessor()], capture().logger);

    await expect(dispatch(job('sample.unknown', {}))).rejects.toThrow(UnrecoverableError);
  });

  it('fails without retry a job whose payload is invalid, naming paths but not values', async () => {
    const dispatch = createJobDispatcher([new SampleEchoProcessor()], capture().logger);
    const run = dispatch(job('sample.echo', { message: '', delayMs: 'secret-value' }));

    await expect(run).rejects.toThrow(UnrecoverableError);
    await expect(run).rejects.toThrow('Invalid payload for sample.echo at message, delayMs');
    await expect(run).rejects.not.toThrow(/secret-value/);
  });

  it('refuses two processors for the same job', () => {
    expect(() =>
      createJobDispatcher([new SampleEchoProcessor(), new SampleEchoProcessor()], capture().logger),
    ).toThrow(InvariantError);
  });
});

describe('createJobDispatcher reporting', () => {
  interface Report {
    readonly error: unknown;
    readonly details: ErrorReport | undefined;
  }

  function recording(): ErrorReporter & { readonly reports: Report[] } {
    const reports: Report[] = [];
    return {
      reports,
      report: (error, details) => {
        reports.push({ error, details });
      },
      flush: () => Promise.resolve(true),
    };
  }

  const failing: JobProcessor = {
    job: sampleEchoJob,
    process: () => Promise.reject(new Error('provider unavailable')),
  };

  it('reports a failure only when no retry follows', async () => {
    const errors = recording();
    const dispatch = createJobDispatcher([failing], capture().logger, errors);
    const attempts = { attempts: 3 };

    await expect(
      dispatch({ ...job('sample.echo', { message: 'x' }), attemptsMade: 0, opts: attempts }),
    ).rejects.toThrow('provider unavailable');
    expect(errors.reports).toEqual([]);

    await expect(
      dispatch({ ...job('sample.echo', { message: 'x' }), attemptsMade: 2, opts: attempts }),
    ).rejects.toThrow('provider unavailable');
    expect(errors.reports.map(({ details }) => details?.tags)).toEqual([
      { queue: 'sample', job: 'sample.echo', jobId: '42', attempt: 3, storeId: undefined },
    ]);
  });

  it('reports a job that cannot succeed at once', async () => {
    const errors = recording();
    const dispatch = createJobDispatcher([new SampleEchoProcessor()], capture().logger, errors);

    await expect(dispatch({ ...job('sample.unknown', {}), opts: { attempts: 5 } })).rejects.toThrow(
      UnrecoverableError,
    );
    expect(errors.reports).toHaveLength(1);
  });

  it('keeps a job that failed for good as a dead letter, and only then', async () => {
    const kept: [string, string][] = [];
    const dispatch = createJobDispatcher(
      [failing],
      capture().logger,
      recording(),
      (failed, error) => {
        kept.push([failed.name, (error as Error).message]);
        return Promise.resolve();
      },
    );
    const attempts = { attempts: 2 };

    await dispatch({ ...job('sample.echo', { message: 'x' }), opts: attempts }).catch(() => null);
    await dispatch({
      ...job('sample.echo', { message: 'x' }),
      attemptsMade: 1,
      opts: attempts,
    }).catch(() => null);

    expect(kept).toEqual([['sample.echo', 'provider unavailable']]);
  });

  it('logs a dead letter that could not be kept, and still fails the job', async () => {
    const output = capture();
    const dispatch = createJobDispatcher([failing], output.logger, recording(), () =>
      Promise.reject(new Error('valkey down')),
    );

    await expect(dispatch(job('sample.echo', { message: 'x' }))).rejects.toThrow(
      'provider unavailable',
    );
    expect(output.lines()).toContainEqual(
      expect.objectContaining({ event: 'job.dead_letter_failed', job: 'sample.echo' }),
    );
  });

  it('puts off a job that waits for another without spending an attempt or reporting it', async () => {
    const errors = recording();
    const kept: unknown[] = [];
    const moves: [number, string | undefined][] = [];
    const seen: number[] = [];
    const waiting: JobProcessor = {
      job: sampleEchoJob,
      process: (_data, { deferrals, retryLater }) => {
        seen.push(deferrals);
        return retryLater(2_000);
      },
    };
    const clock = manualClock('2026-12-08T10:00:00.000Z');
    const dispatch = createJobDispatcher(
      [waiting],
      capture().logger,
      errors,
      (failed) => {
        kept.push(failed);
        return Promise.resolve();
      },
      clock,
    );

    const run = dispatch(
      {
        ...job('sample.echo', { message: 'x' }),
        attemptsMade: 1,
        attemptsStarted: 5,
        opts: { attempts: 2 },
        moveToDelayed: (timestamp, token) => {
          moves.push([timestamp, token]);
          return Promise.resolve();
        },
      },
      'lock-token',
    );

    await expect(run).rejects.toThrow(DelayedError);
    expect(seen).toEqual([3]);
    expect(moves).toEqual([[clock.now().getTime() + 2_000, 'lock-token']]);
    expect(errors.reports).toEqual([]);
    expect(kept).toEqual([]);
  });

  it('refuses to put off a job that cannot be moved', async () => {
    const dispatch = createJobDispatcher(
      [{ job: sampleEchoJob, process: (_data, { retryLater }) => retryLater(10) }],
      capture().logger,
    );

    await expect(dispatch(job('sample.echo', { message: 'x' }))).rejects.toThrow(InvariantError);
  });

  it('runs the job in the trace of its consumer span, and logs and reports with it', async () => {
    const errors = recording();
    const output = capture();
    const dispatch = createJobDispatcher(
      [new SampleEchoProcessor(), { ...failing, job: { ...sampleEchoJob, name: 'sample.fail' } }],
      output.logger,
      errors,
    );
    const span = trace.getTracer('test').startSpan('process sample');
    const { traceId, spanId } = span.spanContext();

    await context.with(trace.setSpan(context.active(), span), async () => {
      await dispatch(job('sample.echo', { message: 'hi' }));
      await dispatch(job('sample.fail', { message: 'hi' })).catch(() => undefined);
    });
    span.end();

    expect(output.lines()[0]).toMatchObject({ event: 'job.completed', traceId, spanId });
    expect(errors.reports[0]?.details).toMatchObject({ traceId, spanId });
  });
});

describe('outageReporter', () => {
  it('logs the first error of an outage and its end, not every attempt in between', () => {
    const output = capture();
    const outage = outageReporter(output.logger, 'sample');

    outage.onReady();
    outage.onError(new Error('connect ECONNREFUSED'));
    outage.onError(new Error('connect ECONNREFUSED'));
    outage.onError(new Error('connect ECONNREFUSED'));
    outage.onReady();
    outage.onError(new Error('connect ECONNREFUSED'));

    expect(
      output.lines().map(({ event, suppressedErrors }) => ({ event, suppressedErrors })),
    ).toEqual([
      { event: 'worker.error', suppressedErrors: undefined },
      { event: 'worker.recovered', suppressedErrors: 2 },
      { event: 'worker.error', suppressedErrors: undefined },
    ]);
  });
});

describe('observeQueues', () => {
  const NOW = '2026-11-21T12:00:00.000Z';

  function queue(name: string, counts: Record<string, number>, oldest?: number): ObservedQueue {
    return {
      name,
      getJobCounts: () => Promise.resolve(counts),
      getWaiting: () =>
        Promise.resolve(oldest === undefined ? [] : [{ timestamp: oldest, delay: 1_000 }]),
    };
  }

  /** The data points of `name`, as attribute sets with their value. */
  async function points(name: string): Promise<{ attributes: unknown; value: unknown }[]> {
    const metric = (await testTelemetry().metrics())
      .at(-1)
      ?.scopeMetrics.flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name);
    return (metric?.dataPoints ?? []).map(({ attributes, value }) => ({ attributes, value }));
  }

  it('observes the jobs of each queue by state, and how long the oldest waiting job has been due', async () => {
    const failures: string[] = [];
    const broken: ObservedQueue = {
      name: 'broken',
      getJobCounts: () => Promise.reject(new Error('Valkey is unreachable')),
      getWaiting: () => Promise.resolve([]),
    };
    const stop = observeQueues(
      metrics.getMeter('test'),
      [
        queue('sample', { waiting: 3, active: 1 }, new Date(NOW).getTime() - 31_000),
        queue('email', { failed: 2 }),
        broken,
      ],
      manualClock(NOW),
      (name) => failures.push(name),
    );
    try {
      const jobs = await points('bullmq.queue.jobs');
      const ages = await points('sb.queue.oldest_waiting_job.age');

      expect(jobs).toEqual(
        expect.arrayContaining([
          {
            attributes: { 'bullmq.queue.name': 'sample', 'bullmq.queue.jobs.state': 'waiting' },
            value: 3,
          },
          {
            attributes: { 'bullmq.queue.name': 'sample', 'bullmq.queue.jobs.state': 'delayed' },
            value: 0,
          },
          {
            attributes: { 'bullmq.queue.name': 'email', 'bullmq.queue.jobs.state': 'failed' },
            value: 2,
          },
        ]),
      );
      expect(jobs).toHaveLength(2 * OBSERVED_STATES.length);
      expect(ages).toEqual(
        expect.arrayContaining([
          { attributes: { 'bullmq.queue.name': 'sample' }, value: 30 },
          { attributes: { 'bullmq.queue.name': 'email' }, value: 0 },
        ]),
      );
      expect(failures).toContain('broken');
    } finally {
      stop();
    }
  });
});

describe('SampleEchoProcessor', () => {
  it('waits the requested time before answering', async () => {
    const started = performance.now();

    await expect(
      new SampleEchoProcessor().process({ message: 'slow', delayMs: 30 }),
    ).resolves.toEqual({
      echoed: 'slow',
    });
    expect(performance.now() - started).toBeGreaterThanOrEqual(25);
  });
});

describe('defineJob', () => {
  it('requires a name of the form <queue>.<action>', () => {
    expect(() => defineJob({ queue: 'sample', name: 'echo', payload: z.object({}) })).toThrow(
      InvariantError,
    );
    expect(() =>
      defineJob({ queue: 'sample', name: 'sample.Echo', payload: z.object({}) }),
    ).toThrow(InvariantError);
    expect(
      defineJob({ queue: 'sample', name: 'sample.echo_twice', payload: z.object({}) }).name,
    ).toBe('sample.echo_twice');
  });
});

describe('enqueueJob', () => {
  function fakeQueue(
    name: string,
  ): JobQueue & { added: { name: string; data: unknown; options: unknown }[] } {
    const added: { name: string; data: unknown; options: unknown }[] = [];
    return {
      name,
      added,
      add: (jobName, data, options) => {
        added.push({ name: jobName, data, options });
        return Promise.resolve({ id: String(added.length) });
      },
    };
  }

  it('adds the parsed payload with the default options and returns the job identifier', async () => {
    const queue = fakeQueue('sample');

    await expect(
      enqueueJob(queue, sampleEchoJob, { message: 'hi' }, { priority: 2 }),
    ).resolves.toBe('1');
    expect(queue.added).toEqual([
      {
        name: 'sample.echo',
        data: { message: 'hi', delayMs: 0 },
        options: { ...DEFAULT_JOB_OPTIONS, priority: 2 },
      },
    ]);
  });

  it('refuses another queue and an invalid payload', async () => {
    await expect(enqueueJob(fakeQueue('email'), sampleEchoJob, { message: 'hi' })).rejects.toThrow(
      'belongs to the sample queue',
    );
    await expect(enqueueJob(fakeQueue('sample'), sampleEchoJob, { message: '' })).rejects.toThrow(
      'does not match its schema',
    );
  });

  it('refuses a queue that returns no identifier', async () => {
    const queue: JobQueue = { name: 'sample', add: () => Promise.resolve({}) };

    await expect(enqueueJob(queue, sampleEchoJob, { message: 'hi' })).rejects.toThrow(
      'no identifier',
    );
  });
});

describe('registerSchedules', () => {
  it('registers each scheduled job once, in UTC, with its options, and only those', async () => {
    const output = capture();
    const calls: [string, Parameters<SchedulerQueue['upsertJobScheduler']>][] = [];
    const queueOf = (name: string): SchedulerQueue => ({
      upsertJobScheduler: (...args) => {
        calls.push([name, args]);
        return Promise.resolve();
      },
    });
    const nightly = defineJob({
      queue: 'scheduled',
      name: 'scheduled.nightly',
      payload: z.object({}),
      options: { attempts: 2 },
      schedule: '15 3 * * *',
    });

    const registered = await registerSchedules(
      [new SampleEchoProcessor(), { job: nightly, process: () => Promise.resolve() }],
      queueOf,
      output.logger,
    );

    expect(registered).toEqual(['scheduled.nightly']);
    expect(calls).toEqual([
      [
        'scheduled',
        [
          'scheduled.nightly',
          { pattern: '15 3 * * *', tz: 'UTC' },
          {
            name: 'scheduled.nightly',
            data: {},
            opts: { ...DEFAULT_JOB_OPTIONS, attempts: 2 },
          },
        ],
      ],
    ]);
    expect(output.lines()).toContainEqual(
      expect.objectContaining({
        event: 'worker.schedules_registered',
        jobs: ['scheduled.nightly'],
      }),
    );
  });

  it('logs nothing when no job is scheduled', async () => {
    const output = capture();

    await expect(
      registerSchedules(
        [new SampleEchoProcessor()],
        () => ({ upsertJobScheduler: () => Promise.resolve() }),
        output.logger,
      ),
    ).resolves.toEqual([]);
    expect(output.lines()).toEqual([]);
  });
});
