import { describe, expect, it } from 'vitest';

import { dateTimeInputOf, parseDateTimeInput } from './date-time-input.ts';

describe('a date and time in the store’s zone', () => {
  it.each([
    ['2026-12-24T18:00', 'Europe/Berlin', '2026-12-24T17:00:00.000Z'],
    ['2026-07-01T00:00', 'Europe/Berlin', '2026-06-30T22:00:00.000Z'],
    ['2026-07-01T00:00', 'Asia/Tehran', '2026-06-30T20:30:00.000Z'],
    ['2026-12-31T23:59', 'America/Los_Angeles', '2027-01-01T07:59:00.000Z'],
    ['2026-01-01T12:00', 'Pacific/Kiritimati', '2025-12-31T22:00:00.000Z'],
  ])('%s in %s is %s, and back', (text, zone, instant) => {
    expect(parseDateTimeInput(text, zone)?.toISOString()).toBe(instant);
    expect(dateTimeInputOf(new Date(instant), zone)).toBe(text);
  });

  it('that comes twice is the first; one that is skipped moves on', () => {
    const zone = 'America/New_York';
    expect(parseDateTimeInput('2026-11-01T01:30', zone)?.toISOString()).toBe(
      '2026-11-01T05:30:00.000Z',
    );
    // 02:30 does not exist on 8 March: 03:30 does.
    expect(parseDateTimeInput('2026-03-08T02:30', zone)?.toISOString()).toBe(
      '2026-03-08T07:30:00.000Z',
    );
  });

  // 26,280 hours there and back take five seconds on a slow machine, the default limit.
  it('is the same every hour of a year, there and back', { timeout: 60_000 }, () => {
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe']) {
      let repeated = 0;
      const start = Date.UTC(2026, 0, 1);
      for (let hour = 0; hour < 365 * 24; hour += 1) {
        const instant = start + hour * 3_600_000;
        const text = dateTimeInputOf(new Date(instant), zone);
        // Only the hour that repeats reads as another instant: the one before.
        if (parseDateTimeInput(text, zone)?.getTime() !== instant) repeated += 1;
      }
      expect(repeated, zone).toBeLessThanOrEqual(1);
    }
  });

  it.each([
    '',
    '2026-12-24',
    '2026-02-30T10:00',
    '2026-12-24T25:00',
    '2026-12-24 18:00',
    'tomorrow',
    'a 16-letter text',
  ])('is none for “%s”', (text) => {
    expect(parseDateTimeInput(text, 'UTC')).toBeNull();
  });
});
