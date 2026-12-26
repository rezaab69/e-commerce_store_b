import { describe, expect, it } from 'vitest';

import { countedUnits, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import { DETECTION_BATCH } from '../application/abandoned.ts';
import { AbandonedCheckoutsProcessor } from './abandoned-carts.processor.ts';

describe('finding abandoned checkouts (P6.3.1)', () => {
  const run = async (batches: number[]) => {
    const hours: number[] = [];
    const { state, units } = countedUnits();
    const processor = new AbandonedCheckoutsProcessor(
      {
        detect: (after) => {
          hours.push(after);
          return Promise.resolve(batches.shift() ?? DETECTION_BATCH);
        },
      },
      { execute: () => Promise.resolve({ recovery: { afterHours: 10 } }) } as never,
      units,
    );
    return {
      result: await processor.process({ storeId: STORE, data: {} }, jobContext()),
      hours,
      state,
    };
  };

  it('asks after the store’s own hours, until a batch is not full', async () => {
    const { hours, result, state } = await run([DETECTION_BATCH, 1]);

    expect(result).toEqual({ found: DETECTION_BATCH + 1 });
    expect([hours, state.units]).toEqual([[10, 10], 2]);
  });

  it('leaves the rest to the next run', async () => {
    expect((await run([])).state.units).toBe(20);
  });
});
