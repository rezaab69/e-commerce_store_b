import { Writable } from 'node:stream';

import { InvariantError } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createLogger } from '../logging/logger.ts';
import { DEFAULT_JOB_OPTIONS, defineJob, enqueueJob, type JobQueue } from './job.ts';
import { SampleEchoProcessor, sampleEchoJob } from './sample.ts';
import { createJobDispatcher, type JobProcessor } from './worker-host.ts';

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

function job(
  name: string,
  data: unknown,
): { id: string; name: string; data: unknown; queueName: string; attemptsMade: number } {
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
