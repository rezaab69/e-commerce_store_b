import { METERED_LIMITS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { UsageMeters } from './usage.ts';

const store = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;

describe('UsageMeters', () => {
  it('reads every meter with its limit and how near it is', async () => {
    const limits: Record<string, number | null> = { 'products.max': 10, 'stores.max': null };
    const meters = new UsageMeters({
      limit: (_store, key) => Promise.resolve(limits[key] === undefined ? 100 : limits[key]),
    });
    for (const key of METERED_LIMITS) meters.register(key, () => Promise.resolve(9));

    const read = await meters.read(store);

    expect(read.map(({ entitlement }) => entitlement)).toEqual([...METERED_LIMITS]);
    expect(read[0]).toEqual({ entitlement: 'products.max', used: 9, limit: 10, level: 'near' });
    expect(read.at(-1)).toMatchObject({ limit: null, level: 'ok' });
  });

  it('refuses a second counter, and a missing one', async () => {
    const meters = new UsageMeters({ limit: () => Promise.resolve(1) });
    meters.register('staff.max', () => Promise.resolve(1));
    expect(() => {
      meters.register('staff.max', () => Promise.resolve(1));
    }).toThrow('Two counters');
    await expect(meters.read(store)).rejects.toThrow('No module counts');
  });
});
