import { describe, expect, it } from 'vitest';

import { dayIn } from '../application/counting.ts';
import { dayAfter, daysOf, previousPeriod, shareBps } from './periods.ts';

describe('the periods of the dashboard (ANL-001)', () => {
  it('are whole days, over months and leap years', () => {
    expect(daysOf({ from: '2028-02-28', to: '2028-03-01' })).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
    expect(daysOf({ from: '2026-12-02', to: '2026-12-01' })).toEqual([]);
    expect(dayAfter('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('are compared with as many days just before', () => {
    expect(previousPeriod({ from: '2026-12-25', to: '2026-12-25' })).toEqual({
      from: '2026-12-24',
      to: '2026-12-24',
    });
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-10-31',
      to: '2026-11-30',
    });
  });

  it('start when the day does where the store is', () => {
    const evening = new Date('2026-12-25T21:00:00.000Z');
    expect(dayIn('UTC', evening)).toBe('2026-12-25');
    expect(dayIn('Asia/Tehran', evening)).toBe('2026-12-26');
  });

  it('have a share of the sessions only when there were any', () => {
    expect(shareBps(1, 3)).toBe(3_333);
    expect(shareBps(0, 3)).toBe(0);
    // An order can end a visit of the day before.
    expect(shareBps(4, 3)).toBe(10_000);
    expect(shareBps(0, 0)).toBeNull();
  });
});
