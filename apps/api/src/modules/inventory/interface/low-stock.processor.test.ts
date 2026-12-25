import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import { LowStockProcessor } from './low-stock.processor.ts';

describe('the daily digest of what runs out (INV-005)', () => {
  const at = (now: string, timezone: string | null) =>
    new LowStockProcessor(
      { digest: () => Promise.resolve(3) },
      { publicStore: () => Promise.resolve(timezone === null ? null : { timezone }) } as never,
      countedUnits().units,
      manualClock(new Date(now)),
    ).process({ storeId: STORE, data: {} }, jobContext());

  it('is made in the hour that is the morning where the store is', async () => {
    expect(await at('2026-12-25T04:30:00.000Z', 'Asia/Tehran')).toEqual({ told: 3 });
    expect(await at('2026-12-25T07:30:00.000Z', 'Europe/Berlin')).toEqual({ told: 3 });
  });

  it('is not made in any other, nor for a store that is gone', async () => {
    expect(await at('2026-12-25T08:30:00.000Z', 'Asia/Tehran')).toEqual({ told: 0 });
    expect(await at('2026-12-25T08:30:00.000Z', null)).toEqual({ told: 0 });
  });
});
