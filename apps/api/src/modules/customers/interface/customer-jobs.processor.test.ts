import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { RETENTION_BATCH } from '../application/sign-in.ts';
import { customerTestbed } from '../test-support/testbed.ts';
import {
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './customer-jobs.processor.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const JOB = { jobId: '1', attempt: 1 } as unknown as Parameters<
  SignInCleanupProcessor['process']
>[1];

/** Runs each step at once, and says whether one is open. */
function stepUnits() {
  const state = { open: false, units: 0 };
  const run = async <T>(_context: unknown, fn: () => Promise<T>): Promise<T> => {
    state.open = true;
    state.units += 1;
    try {
      return await fn();
    } finally {
      state.open = false;
    }
  };
  return { state, units: { run } as unknown as UnitOfWork };
}

describe('the nightly deletion', () => {
  it('deletes in batches until one is not full', async () => {
    const { state, units } = stepUnits();
    const batches = [RETENTION_BATCH, RETENTION_BATCH, 3];
    const processor = new SignInCleanupProcessor(
      { deleteEnded: () => Promise.resolve(batches.shift() ?? 0) } as never,
      units,
    );

    expect(await processor.process({ storeId: STORE, data: {} }, JOB)).toEqual({ batches: 3 });
    expect(state.units).toBe(3);
  });

  it('starts one job for each store and day', async () => {
    const added: unknown[] = [];
    const processor = new SignInCleanupScheduleProcessor(
      { storeIdsAfter: () => Promise.resolve([STORE]) },
      {
        name: 'scheduled',
        add: (_name, data, options) => {
          added.push([data, options?.jobId]);
          return Promise.resolve({ id: '1' });
        },
      },
      customerTestbed().clock,
    );

    expect(await processor.process({}, { jobId: '9' })).toEqual({ stores: 1 });
    expect(added).toEqual([
      [{ storeId: STORE, data: {} }, `customer-sign-in-cleanup-${STORE}-2026-12-22`],
    ]);
  });
});
