import { describe, expect, it } from 'vitest';

import { addDays, rangeOfSearch } from './date-range-search.ts';

describe('a period of days', () => {
  it('is the last 30 with today, those asked for, or two days of one’s own', () => {
    const today = '2026-12-25';
    expect(rangeOfSearch({}, today)).toEqual({ from: '2026-11-26', to: today });
    expect(rangeOfSearch({ days: '7' }, today)).toEqual({ from: '2026-12-19', to: today });
    const own = { from: '2026-01-01', to: '2026-01-31' };
    expect(rangeOfSearch({ ...own, days: '7' }, today)).toEqual(own);
  });

  it('counts across months and leap days', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });
});
