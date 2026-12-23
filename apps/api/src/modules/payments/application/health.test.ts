import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { AWAY_MS, FAILURES_UNTIL_AWAY, ProviderHealth } from './health.ts';

const LIVE = { provider: 'fake', mode: 'live' } as const;

describe('a provider that does not answer (commerce flows §12)', () => {
  it('is away after a few calls in a row, until it is tried again', () => {
    const clock = manualClock('2027-01-01T12:00:00.000Z');
    const health = new ProviderHealth(clock);

    for (let call = 1; call < FAILURES_UNTIL_AWAY; call += 1) health.report(LIVE, false);
    expect(health.isAway(LIVE)).toBe(false);
    health.report(LIVE, false);
    expect(health.isAway(LIVE)).toBe(true);
    // Another account of the same provider is not affected.
    expect(health.isAway({ ...LIVE, mode: 'test' })).toBe(false);

    clock.advance(AWAY_MS);
    expect(health.isAway(LIVE)).toBe(false);
    // Still nothing: away again at once.
    health.report(LIVE, false);
    expect(health.isAway(LIVE)).toBe(true);
  });

  it('is back with one answer', () => {
    const health = new ProviderHealth(manualClock('2027-01-01T12:00:00.000Z'));
    for (let call = 0; call < FAILURES_UNTIL_AWAY; call += 1) health.report(LIVE, false);

    health.report(LIVE, true);
    health.report(LIVE, false);

    expect(health.isAway(LIVE)).toBe(false);
  });
});
