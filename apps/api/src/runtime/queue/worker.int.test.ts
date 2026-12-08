// The worker against Valkey in a container: jobs flow from a producer to a processor, invalid
// payloads fail without retries, and closing drains active jobs. The worker runs the echo job of
// the tests in place of its own processors, and its outbox relay stays off.
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { context, SpanKind, trace } from '@opentelemetry/api';
import { Job, Queue, QueueEvents } from 'bullmq';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { testTelemetry } from '../../../test/telemetry.ts';
import { loadApiEnv } from '../../env.ts';
import { SampleEchoProcessor, sampleEchoJob } from '../../test-support/echo-job.ts';
import { WorkerModule } from '../../worker.module.ts';
import { OutboxRelay } from '../events/outbox-relay.ts';
import { createLogger } from '../logging/logger.ts';
import { JOB_PROCESSORS } from '../tokens.ts';
import { enqueueJob, producerQueueOptions, QUEUE_PREFIX, queueConnection } from './job.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: {
    APP_ENV: 'test',
    DATABASE_URL: database.runtime,
    SYSTEM_DATABASE_URL: database.system,
    VALKEY_URL: valkeyUrl,
  },
});
const logger = createLogger({
  service: 'worker',
  level: 'silent',
  environment: env.APP_ENV,
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

let queue: Queue;
let events: QueueEvents;

beforeAll(async () => {
  queue = new Queue('sample', {
    connection: queueConnection(env, 'sb-test-producer'),
    prefix: QUEUE_PREFIX,
  });
  events = new QueueEvents('sample', {
    connection: queueConnection(env, 'sb-test-events'),
    prefix: QUEUE_PREFIX,
  });
  await events.waitUntilReady();
  await queue.obliterate({ force: true });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await Promise.all([queue.close(), events.close()]);
});

/** A worker process's application, as `worker.ts` starts it, running only the echo job. */
async function startWorker(): Promise<INestApplicationContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(env, logger)],
  })
    .overrideProvider(JOB_PROCESSORS)
    .useValue([new SampleEchoProcessor()])
    .overrideProvider(OutboxRelay)
    .useValue({})
    .compile();
  return moduleRef.init();
}

async function waitForState(job: Job, state: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await job.getState()) === state) return;
    await sleep(20);
  }
  throw new Error(`job ${String(job.id)} never became ${state}`);
}

describe('the worker with Valkey', () => {
  it('processes a job enqueued by a producer', async () => {
    const worker = await startWorker();
    try {
      const id = await enqueueJob(queue, sampleEchoJob, { message: 'hello' });
      const job = await Job.fromId(queue, id);

      await expect(job?.waitUntilFinished(events, 10_000)).resolves.toEqual({ echoed: 'hello' });
    } finally {
      await worker.close();
    }
  });

  it('processes a job in the trace of the request that enqueued it, and traces nothing else', async () => {
    const traced = new Queue('sample', producerQueueOptions(env, 'sb-test-traced-producer'));
    const worker = await startWorker();
    try {
      testTelemetry().reset();
      const request = trace.getTracer('test').startSpan('POST /admin/v1/things');
      const { traceId } = request.spanContext();

      const id = await context.with(trace.setSpan(context.active(), request), () =>
        enqueueJob(traced, sampleEchoJob, { message: 'traced' }),
      );
      request.end();
      const job = await Job.fromId(queue, id);
      await job?.waitUntilFinished(events, 10_000);
      // The consumer span ends once the job has been moved to completed.
      await sleep(200);

      const spans = testTelemetry().spans();
      const ofTrace = spans.filter((span) => span.spanContext().traceId === traceId);
      expect(ofTrace.map(({ name, kind }) => [name, kind])).toEqual(
        expect.arrayContaining([
          ['add sample.sample.echo', SpanKind.PRODUCER],
          ['process sample', SpanKind.CONSUMER],
        ]),
      );
      // BullMQ's own work (polling, locks, stalled checks) starts no trace of its own.
      expect(spans.filter((span) => span.spanContext().traceId !== traceId)).toEqual([]);
    } finally {
      await worker.close();
      await traced.close();
    }
  });

  it('fails a job with an invalid payload once, without retries', async () => {
    const worker = await startWorker();
    try {
      // Bypasses the producer's own validation, as a job from an older release might.
      const added = await queue.add('sample.echo', { message: '' }, { attempts: 3 });

      await expect(added.waitUntilFinished(events, 10_000)).rejects.toThrow('Invalid payload');
      const failed = await Job.fromId(queue, String(added.id));
      expect(failed?.attemptsMade).toBe(1);
      expect(await failed?.getState()).toBe('failed');
    } finally {
      await worker.close();
    }
  });

  it('finishes the active job before it closes', async () => {
    const worker = await startWorker();
    const id = await enqueueJob(queue, sampleEchoJob, { message: 'slow', delayMs: 1_000 });
    const job = await Job.fromId(queue, id);
    if (job === undefined) throw new Error('the job was not stored');
    await waitForState(job, 'active');

    await worker.close();

    expect(await job.getState()).toBe('completed');
    expect((await Job.fromId(queue, id))?.returnvalue).toEqual({ echoed: 'slow' });
  });
});
