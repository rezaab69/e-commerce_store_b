// The worker against the local Valkey of `pnpm infra:up`: jobs flow from a producer to the
// sample processor, invalid payloads fail without retries, and closing drains active jobs.
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Job, Queue, QueueEvents } from 'bullmq';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { loadApiEnv } from '../../env.ts';
import { WorkerModule } from '../../worker.module.ts';
import { createLogger } from '../logging/logger.ts';
import { enqueueJob, QUEUE_PREFIX, queueConnection } from './job.ts';
import { sampleEchoJob } from './sample.ts';

const env = loadApiEnv({
  overrides: { APP_ENV: 'test', VALKEY_URL: inject('testServices').valkeyUrl },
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

/** A worker process's application, started as `worker.ts` starts it. */
function startWorker(): Promise<INestApplicationContext> {
  return NestFactory.createApplicationContext(WorkerModule.forRoot(env, logger), { logger: false });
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
