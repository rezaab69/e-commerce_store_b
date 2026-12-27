import { describe, expect, it, vi } from 'vitest';

import { createSiteApi, remembered } from './api.ts';

describe('what the API said', () => {
  it('is kept for five minutes, and longer while the API is away', async () => {
    let now = 0;
    const onError = vi.fn();
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('first');
    const ask = remembered(load, () => now, onError);
    await expect(ask()).resolves.toBe('first');
    now = 299_999;
    await expect(ask()).resolves.toBe('first');
    expect(load).toHaveBeenCalledTimes(1);

    now = 300_000;
    load.mockRejectedValueOnce(new Error('away'));
    await expect(ask()).resolves.toBe('first');
    expect(onError).toHaveBeenCalledTimes(1);
    await ask();
    expect(load).toHaveBeenCalledTimes(2);

    now += 15_000;
    load.mockResolvedValueOnce('second');
    await expect(ask()).resolves.toBe('second');
  });

  it('is nothing when there never was an answer, and is asked for once by many', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('away'));
    const ask = remembered(load, () => 1, vi.fn());
    await expect(Promise.all([ask(), ask()])).resolves.toEqual([null, null]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('comes through the typed client', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ trialDays: 14, trialPlan: 'Growth', plans: [] })),
    );
    const api = createSiteApi('http://api.test', fetchImpl);
    await expect(api.listPublicPlans()).resolves.toEqual({
      trialDays: 14,
      trialPlan: 'Growth',
      plans: [],
    });
  });
});
