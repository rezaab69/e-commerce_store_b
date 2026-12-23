import { describe, expect, it } from 'vitest';

import { dayEnd, dayStart } from './order-text.ts';

describe('the days of the order list', () => {
  it('begin and end by the clocks of the store', () => {
    expect(dayStart('2026-12-22', 'Europe/Berlin')).toBe('2026-12-21T23:00:00.000Z');
    expect(dayEnd('2026-12-22', 'Europe/Berlin')).toBe('2026-12-22T23:00:00.000Z');
  });

  it('are as long as the day: 23 hours when the clocks go forward', () => {
    expect(dayStart('2026-03-29', 'Europe/Berlin')).toBe('2026-03-28T23:00:00.000Z');
    expect(dayEnd('2026-03-29', 'Europe/Berlin')).toBe('2026-03-29T22:00:00.000Z');
    expect(dayEnd('2026-12-31', 'UTC')).toBe('2027-01-01T00:00:00.000Z');
  });

  it('are nothing when the address holds no date', () => {
    expect(dayStart('2026-02-30', 'UTC')).toBeUndefined();
    expect(dayEnd('soon', 'UTC')).toBeUndefined();
  });
});
