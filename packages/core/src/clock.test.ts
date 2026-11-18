import { afterEach, describe, expect, it, vi } from 'vitest';

import { manualClock, systemClock } from './clock.ts';

const START = '2026-11-16T09:30:00.000Z';

describe('systemClock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the system time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(START));
    // P0-WP6 Verify: a deliberately wrong expectation. This branch is never merged.
    expect(systemClock.now().toISOString()).toBe('2026-11-16T09:30:01.000Z');
  });

  it('returns a new Date on every call', () => {
    expect(systemClock.now()).not.toBe(systemClock.now());
  });
});

describe('manualClock', () => {
  it('starts at the given instant, as a string or a Date', () => {
    expect(manualClock(START).now().toISOString()).toBe(START);
    expect(manualClock(new Date(START)).now().toISOString()).toBe(START);
  });

  it('moves only when told to, forward or back', () => {
    const clock = manualClock(START);
    clock.advance(1500);
    expect(clock.now().toISOString()).toBe('2026-11-16T09:30:01.500Z');
    clock.advance(-60_000);
    expect(clock.now().toISOString()).toBe('2026-11-16T09:29:01.500Z');
    clock.set('2027-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('hands out copies, so changing a returned Date does not move the clock', () => {
    const clock = manualClock(START);
    clock.now().setUTCFullYear(1999);
    expect(clock.now().toISOString()).toBe(START);
  });

  it('rejects invalid instants and steps', () => {
    expect(() => manualClock('not a date')).toThrow(RangeError);
    const clock = manualClock(START);
    expect(() => {
      clock.set('tomorrow');
    }).toThrow(RangeError);
    expect(() => {
      clock.advance(Number.NaN);
    }).toThrow(RangeError);
    expect(() => {
      clock.advance(Number.MAX_SAFE_INTEGER);
    }).toThrow(RangeError);
    expect(clock.now().toISOString()).toBe(START);
  });
});
