import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { EveryStoreProcessor, PERIODS } from './every-store.ts';
import { defineJob } from './job.ts';
import { defineTenantJob } from './tenant-job.ts';

const everyJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.sample_all',
  payload: z.object({}),
  schedule: '0 * * * *',
});
const storeJob = defineTenantJob({
  queue: 'scheduled',
  name: 'scheduled.sample_store',
  data: z.object({}),
});
const idOf = (index: number) =>
  `0193a9c4-1a2b-7c3d-8e4f-${String(index).padStart(12, '0')}` as Uuid;

describe('work for every store', () => {
  it('makes one job per store and period, through every page of stores', async () => {
    const all = Array.from({ length: 501 }, (_, index) => idOf(index));
    const added: { data: unknown; jobId: string | undefined }[] = [];
    const processor = new EveryStoreProcessor(everyJob, storeJob, 'hour', {
      stores: {
        storeIdsAfter: (after, limit) => {
          const start = after === null ? 0 : all.indexOf(after) + 1;
          return Promise.resolve(all.slice(start, start + limit));
        },
      },
      queue: {
        name: 'scheduled',
        add: (_name, data, options) => {
          added.push({ data, jobId: options?.jobId });
          return Promise.resolve({ id: '1' });
        },
      },
      clock: manualClock(new Date('2026-12-25T10:20:30.000Z')),
    });

    expect(await processor.process({}, { jobId: '7' })).toEqual({ stores: 501 });
    expect(added).toHaveLength(501);
    expect(added[500]).toEqual({
      data: { storeId: all[500], data: {} },
      jobId: `scheduled-sample-store-${idOf(500)}-2026-12-25T10`,
    });
  });

  it('names a period without a colon, which a job identifier must not have', () => {
    const now = new Date('2026-12-25T10:27:30.000Z');
    expect(PERIODS.day(now)).toBe('2026-12-25');
    expect(PERIODS.hour(now)).toBe('2026-12-25T10');
    expect(PERIODS.tenMinutes(now)).toBe('2026-12-25T10-2');
  });
});
