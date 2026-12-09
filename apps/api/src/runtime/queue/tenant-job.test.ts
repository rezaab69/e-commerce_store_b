import { Writable } from 'node:stream';

import { InvariantError, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createLogger } from '../logging/logger.ts';
import type { StoreContext } from '../tenant/store-context.ts';
import type { JobQueue } from './job.ts';
import {
  defineTenantJob,
  enqueueTenantJob,
  SteppedTenantJobProcessor,
  type StoreStep,
  TenantJobProcessor,
  type TenantUnits,
} from './tenant-job.ts';
import { createJobDispatcher, type JobContext } from './worker-host.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;

const recountJob = defineTenantJob({
  queue: 'sample',
  name: 'sample.recount',
  data: z.object({ productId: z.string().min(1) }),
});

/** Units that record the contexts they ran work in, without a database. */
class FakeUnits implements TenantUnits {
  readonly contexts: StoreContext[] = [];
  #open: StoreContext | undefined;

  get context(): StoreContext {
    if (this.#open === undefined) throw new InvariantError('No unit of work is open');
    return this.#open;
  }

  async run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T> {
    this.contexts.push(context);
    this.#open = context;
    try {
      return await fn();
    } finally {
      this.#open = undefined;
    }
  }
}

class RecountProcessor extends TenantJobProcessor<typeof recountJob.data> {
  readonly job = recountJob;
  readonly seen: { productId: string; storeId: Uuid; attempt: number }[] = [];
  readonly #units: FakeUnits;

  constructor(units: FakeUnits) {
    super(units);
    this.#units = units;
  }

  protected processInStore(
    data: { productId: string },
    context: JobContext,
  ): Promise<{ recounted: string }> {
    this.seen.push({
      productId: data.productId,
      storeId: this.#units.context.storeId,
      attempt: context.attempt,
    });
    return Promise.resolve({ recounted: data.productId });
  }
}

/** Records which steps ran inside a unit, and that the network call between them ran outside. */
class SteppedRecountProcessor extends SteppedTenantJobProcessor<typeof recountJob.data> {
  readonly job = recountJob;
  readonly trace: string[] = [];
  readonly #units: FakeUnits;

  constructor(units: FakeUnits) {
    super(units);
    this.#units = units;
  }

  protected async processSteps(
    data: { productId: string },
    { inStore }: { readonly inStore: StoreStep },
  ): Promise<string> {
    await inStore(() => {
      this.trace.push(`read in ${this.#units.context.storeId}`);
      return Promise.resolve();
    });
    this.trace.push(this.#isOpen() ? 'network inside a unit' : 'network outside a unit');
    await inStore(() => {
      this.trace.push(`write in ${this.#units.context.storeId}`);
      return Promise.resolve();
    });
    return data.productId;
  }

  #isOpen(): boolean {
    try {
      return this.#units.context.storeId.length > 0;
    } catch {
      return false;
    }
  }
}

function silentLogger(): ReturnType<typeof createLogger> {
  return createLogger({
    service: 'worker',
    level: 'silent',
    environment: 'test',
    version: '0',
    destination: new Writable({
      write: (_chunk, _encoding, callback) => {
        callback();
      },
    }),
  });
}

function recordingQueue(): JobQueue & { readonly added: { name: string; data: unknown }[] } {
  const added: { name: string; data: unknown }[] = [];
  return {
    name: 'sample',
    added,
    add: (name, data) => {
      added.push({ name, data });
      return Promise.resolve({ id: String(added.length) });
    },
  };
}

describe('tenant jobs (P1.3.3)', () => {
  it('carries the store in the envelope, beside the job’s own data', () => {
    expect(recountJob.payload.parse({ storeId: STORE, data: { productId: 'p1' } })).toEqual({
      storeId: STORE,
      data: { productId: 'p1' },
    });
    expect(recountJob.payload.safeParse({ data: { productId: 'p1' } }).success).toBe(false);
    expect(
      recountJob.payload.safeParse({ storeId: 'store-a', data: { productId: 'p1' } }).success,
    ).toBe(false);
  });

  it('is enqueued with the store of the open unit, never one the producer names', async () => {
    const units = new FakeUnits();
    const queue = recordingQueue();

    await units.run({ storeId: STORE, actor: { kind: 'system', task: 'test' } }, () =>
      enqueueTenantJob(queue, units, recountJob, { productId: 'p1' }),
    );

    expect(queue.added).toEqual([
      { name: 'sample.recount', data: { storeId: STORE, data: { productId: 'p1' } } },
    ]);
  });

  it('cannot be enqueued outside a unit of work', async () => {
    await expect(
      enqueueTenantJob(recordingQueue(), new FakeUnits(), recountJob, { productId: 'p1' }),
    ).rejects.toThrow(InvariantError);
  });

  it('runs in a unit of the envelope’s store, with the job as the actor', async () => {
    const units = new FakeUnits();
    const processor = new RecountProcessor(units);
    const dispatch = createJobDispatcher([processor], silentLogger());

    await expect(
      dispatch({
        id: '7',
        name: 'sample.recount',
        data: { storeId: STORE, data: { productId: 'p1' } },
        queueName: 'sample',
        attemptsMade: 1,
      }),
    ).resolves.toEqual({ recounted: 'p1' });
    expect(units.contexts).toEqual([
      { storeId: STORE, actor: { kind: 'job', job: 'sample.recount', jobId: '7' } },
    ]);
    expect(processor.seen).toEqual([{ productId: 'p1', storeId: STORE, attempt: 2 }]);
  });

  it('fails without retries when the envelope has no store', async () => {
    const units = new FakeUnits();
    const dispatch = createJobDispatcher([new RecountProcessor(units)], silentLogger());

    await expect(
      dispatch({
        id: '8',
        name: 'sample.recount',
        data: { data: { productId: 'p1' } },
        queueName: 'sample',
        attemptsMade: 0,
      }),
    ).rejects.toThrow(UnrecoverableError);
    expect(units.contexts).toEqual([]);
  });

  it('runs a stepped job in one unit per step, and nothing between the steps', async () => {
    const units = new FakeUnits();
    const processor = new SteppedRecountProcessor(units);
    const dispatch = createJobDispatcher([processor], silentLogger());

    await expect(
      dispatch({
        id: '9',
        name: 'sample.recount',
        data: { storeId: STORE, data: { productId: 'p1' } },
        queueName: 'sample',
        attemptsMade: 0,
      }),
    ).resolves.toBe('p1');
    expect(processor.trace).toEqual([
      `read in ${STORE}`,
      'network outside a unit',
      `write in ${STORE}`,
    ]);
    const asJob = { storeId: STORE, actor: { kind: 'job', job: 'sample.recount', jobId: '9' } };
    expect(units.contexts).toEqual([asJob, asJob]);
  });
});
