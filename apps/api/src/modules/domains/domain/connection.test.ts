import { describe, expect, it } from 'vitest';

import {
  afterCheck,
  type ConnectionState,
  DAY_MS,
  GRACE_MS,
  type Observation,
  PENDING_FOR_MS,
  toBeChecked,
} from './connection.ts';

const NOW = new Date('2026-12-24T12:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const GOOD: Observation = {
  ownership: 'proven',
  verifiedElsewhere: false,
  edge: { routed: true, certificate: 'active' },
};
const MISSING: Observation = { ownership: 'missing', verifiedElsewhere: false, edge: null };
const LEADS_AWAY: Observation = { ...GOOD, edge: { routed: false, certificate: 'failed' } };

const ACTIVE: ConnectionState = {
  ...afterCheck(toBeChecked(NOW), GOOD, NOW),
  isPrimary: true,
};

describe('a new domain (P5.7.2)', () => {
  it('serves its store once its records and its certificate are there', () => {
    expect(ACTIVE).toMatchObject({
      verification: 'verified',
      certificate: 'active',
      problem: null,
      failingSince: null,
      verifiedAt: NOW,
      nextCheckAt: later(DAY_MS),
    });
  });

  it('is looked at every minute at first, then less often, for two weeks', () => {
    let state = afterCheck(toBeChecked(NOW), MISSING, NOW);
    expect(state).toMatchObject({ verification: 'pending', problem: 'ownership_missing' });
    expect(state.nextCheckAt).toEqual(later(60_000));
    state = afterCheck(state, MISSING, later(2 * 3_600_000));
    expect(state.nextCheckAt).toEqual(later(2 * 3_600_000 + 600_000));
    state = afterCheck(state, { ...MISSING, ownership: 'mismatch' }, later(2 * DAY_MS));
    expect(state).toMatchObject({ verification: 'pending', problem: 'ownership_mismatch' });
    expect(state.nextCheckAt).toEqual(later(2 * DAY_MS + 3_600_000));
    state = afterCheck(state, MISSING, later(PENDING_FOR_MS));
    expect(state).toMatchObject({ verification: 'failed', nextCheckAt: null });
  });

  it('waits for DNS that does not answer, however long', () => {
    const silent: Observation = { ...MISSING, ownership: 'unknown' };
    const first = afterCheck(toBeChecked(NOW), silent, NOW);
    expect(first).toMatchObject({ verification: 'pending', problem: 'dns_unavailable' });
    expect(afterCheck(first, silent, later(PENDING_FOR_MS)).verification).toBe('pending');
  });

  it('is refused while another store’s proof holds', () => {
    expect(afterCheck(toBeChecked(NOW), { ...GOOD, verifiedElsewhere: true }, NOW)).toMatchObject({
      verification: 'failed',
      problem: 'taken',
      nextCheckAt: null,
    });
  });

  it('is verified before it leads here, and says what is missing', () => {
    const pending = afterCheck(toBeChecked(NOW), MISSING, NOW);
    const proven = afterCheck(pending, LEADS_AWAY, later(DAY_MS * 5));
    expect(proven).toMatchObject({
      verification: 'verified',
      certificate: 'failed',
      problem: 'not_routed',
      // Counted from now: the proof was what was missing until now.
      failingSince: later(DAY_MS * 5),
    });
    const making = { ...GOOD, edge: { routed: true, certificate: 'pending' } } as const;
    expect(afterCheck(proven, making, later(DAY_MS * 5))).toMatchObject({
      certificate: 'pending',
      problem: 'certificate',
    });
  });
});

describe('a domain in use (P5.7.4)', () => {
  it('is released when its proof stays away for three days', () => {
    const warned = afterCheck(ACTIVE, MISSING, NOW);
    expect(warned).toMatchObject({
      verification: 'verified',
      isPrimary: true,
      certificate: 'active',
      problem: 'ownership_missing',
    });
    expect(afterCheck(warned, MISSING, later(GRACE_MS - 1)).verification).toBe('verified');
    expect(afterCheck(warned, MISSING, later(GRACE_MS))).toMatchObject({
      verification: 'failed',
      isPrimary: false,
      verifiedAt: null,
      nextCheckAt: null,
    });
    expect(afterCheck(warned, GOOD, later(DAY_MS))).toMatchObject({
      problem: null,
      failingSince: null,
      isPrimary: true,
    });
  });

  it('stays while DNS does not answer', () => {
    const silent: Observation = {
      ownership: 'unknown',
      verifiedElsewhere: false,
      edge: { routed: null, certificate: 'pending' },
    };
    expect(afterCheck(ACTIVE, silent, later(GRACE_MS * 2))).toMatchObject({
      verification: 'verified',
      certificate: 'active',
      isPrimary: true,
      problem: null,
    });
  });

  it('stops being primary, but stays the store’s, when it leads elsewhere for three days', () => {
    const away = afterCheck(ACTIVE, LEADS_AWAY, NOW);
    expect(away).toMatchObject({ isPrimary: true, problem: 'not_routed' });
    expect(afterCheck(away, LEADS_AWAY, later(GRACE_MS))).toMatchObject({
      verification: 'verified',
      isPrimary: false,
      problem: 'not_routed',
    });
  });
});
