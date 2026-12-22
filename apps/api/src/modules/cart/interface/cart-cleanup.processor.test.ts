// The nightly cleanup's jobs (P4.2.1): one per store and day, whatever the number of stores.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import { cartCleanupJob, cartCleanupScheduleJob } from '../infrastructure/cart-jobs.ts';
import { CartCleanupScheduleProcessor } from './cart-cleanup.processor.ts';

const storeId = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;

function schedule(stores: number) {
  const jobs: string[] = [];
  const all = Array.from({ length: stores }, (_, n) => storeId(n));
  const directory = {
    storeIdsAfter: (after: Uuid | null, limit: number) => {
      const from = after === null ? 0 : all.indexOf(after) + 1;
      return Promise.resolve(all.slice(from, from + limit));
    },
  };
  const queue: JobQueue = {
    name: cartCleanupJob.queue,
    add: (_name, _data, options) => {
      jobs.push(options?.jobId ?? '');
      return Promise.resolve({ id: options?.jobId });
    },
  };
  const clock = { now: () => new Date('2026-12-22T04:50:00.000Z') };
  return { jobs, processor: new CartCleanupScheduleProcessor(directory, queue, clock) };
}

describe('CartCleanupScheduleProcessor', () => {
  it('starts one job per store, a page of stores at a time, named by store and day', async () => {
    const { jobs, processor } = schedule(1_001);
    await expect(processor.process({}, { jobId: 'nightly' })).resolves.toEqual({ stores: 1_001 });
    expect(new Set(jobs).size).toBe(1_001);
    expect(jobs[0]).toBe(`cart-cleanup-${storeId(0)}-2026-12-22`);
  });

  it('starts none without stores', async () => {
    const { jobs, processor } = schedule(0);
    await expect(processor.process({}, { jobId: 'nightly' })).resolves.toEqual({ stores: 0 });
    expect(jobs).toEqual([]);
  });

  it('runs every night', () => {
    expect(cartCleanupScheduleJob).toMatchObject({
      name: 'scheduled.cart_cleanup',
      schedule: '50 4 * * *',
    });
  });
});
