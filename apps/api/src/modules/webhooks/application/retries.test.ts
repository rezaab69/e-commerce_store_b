import { describe, expect, it } from 'vitest';

import { failsForTooLong, nextAttemptAt } from './retries.ts';

const START = new Date('2026-12-28T10:00:00.000Z');
const after = (ms: number) => new Date(START.getTime() + ms);
const HOUR = 3_600_000;

describe('nextAttemptAt', () => {
  it('waits longer each time and ends 48 hours after the event', () => {
    const waits: number[] = [];
    let now = START;
    for (let attempts = 1; ; attempts += 1) {
      const next = nextAttemptAt({ topic: 'order.placed', createdAt: START, attempts }, now);
      if (next === null) break;
      waits.push((next.getTime() - now.getTime()) / 1_000);
      now = next;
    }

    expect(waits.slice(0, 8)).toEqual([30, 90, 270, 810, 2_430, 7_290, 21_870, 28_800]);
    expect(waits.length + 1).toBe(13);
    expect(now).toEqual(after(48 * HOUR));
  });

  it('gives up on a delivery that was held up past its time', () => {
    const delivery = { topic: 'order.placed', createdAt: START, attempts: 1 };
    expect(nextAttemptAt(delivery, after(50 * HOUR))).toBeNull();
  });

  it('tries a test once', () => {
    expect(
      nextAttemptAt({ topic: 'webhook.test', createdAt: START, attempts: 1 }, START),
    ).toBeNull();
  });
});

describe('failsForTooLong', () => {
  it('is seven days without a delivery that arrived', () => {
    expect(failsForTooLong(START, after(7 * 24 * HOUR - 1))).toBe(false);
    expect(failsForTooLong(START, after(7 * 24 * HOUR))).toBe(true);
  });
});
