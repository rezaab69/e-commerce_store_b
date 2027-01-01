import { describe, expect, it } from 'vitest';

import {
  isoOfJalali,
  jalaliInputOf,
  jalaliMonthLength,
  jalaliOf,
  parseJalaliInput,
} from './jalali.ts';

describe('days of the Persian calendar', () => {
  it.each([
    ['2027-01-01', 1405, 10, 11],
    ['2026-03-21', 1405, 1, 1],
    ['2025-03-20', 1403, 12, 30],
    ['2024-03-20', 1403, 1, 1],
    ['1979-02-11', 1357, 11, 22],
  ])('%s is %i/%i/%i, and back', (iso, year, month, day) => {
    expect(jalaliOf(iso)).toEqual({ year, month, day });
    expect(isoOfJalali({ year, month, day })).toBe(iso);
  });

  it('is the same every day of forty years, there and back', () => {
    for (let time = Date.UTC(2005, 0, 1); time < Date.UTC(2045, 0, 1); time += 86_400_000) {
      const iso = new Date(time).toISOString().slice(0, 10);
      const day = jalaliOf(iso);
      if (day === null || isoOfJalali(day) !== iso) expect.fail(iso);
    }
  }, 60_000);

  it('knows how long a month is, and the years with a 30 Esfand', () => {
    expect([1, 6, 7, 11].map((month) => jalaliMonthLength(1405, month))).toEqual([31, 31, 30, 30]);
    expect([1403, 1404, 1408].map((year) => jalaliMonthLength(year, 12))).toEqual([30, 29, 30]);
  });

  it('reads what is typed in digits of any script', () => {
    expect(jalaliInputOf('2027-01-01')).toBe('۱۴۰۵/۱۰/۱۱');
    for (const text of ['۱۴۰۵/۱۰/۱۱', ' 1405-10-11 ', '١٤٠٥/١٠/١١', '1405.10.11']) {
      expect(parseJalaliInput(text)).toBe('2027-01-01');
    }
    expect(parseJalaliInput('۱۴۰۵/۱/۱')).toBe('2026-03-21');
  });

  it.each(['', '1405/10', '1405/13/01', '1404/12/30', '1405/07/31', '2027-01-01', 'امروز'])(
    'is none for “%s”',
    (text) => {
      expect(parseJalaliInput(text)).toBeNull();
    },
  );

  it('shows nothing for a text that is no day', () => {
    expect(jalaliInputOf('')).toBe('');
    expect(jalaliInputOf('2026-02-30')).toBe('');
  });
});
