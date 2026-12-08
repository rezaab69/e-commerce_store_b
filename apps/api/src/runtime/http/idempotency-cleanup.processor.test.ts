import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { IdempotencyCleanupProcessor } from './idempotency-cleanup.processor.ts';

describe('IdempotencyCleanupProcessor', () => {
  it('deletes the keys expired by now, nightly', async () => {
    const clock = manualClock('2026-12-08T03:50:00.000Z');
    const asked: Date[] = [];
    const processor = new IdempotencyCleanupProcessor(
      {
        deleteExpired: (now) => {
          asked.push(now);
          return Promise.resolve(3);
        },
      },
      clock,
    );

    expect(await processor.process()).toEqual({ deleted: 3 });
    expect(asked).toEqual([clock.now()]);
    expect(processor.job.schedule).toBe('50 3 * * *');
  });
});
