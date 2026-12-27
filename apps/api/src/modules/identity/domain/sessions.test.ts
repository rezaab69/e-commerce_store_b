import { describe, expect, it } from 'vitest';

import {
  emailedTokenExpiry,
  isEmailedTokenUsable,
  isSessionActive,
  needsTouch,
  newSessionTimes,
  retentionCutoffs,
  sessionEndedAt,
  sessionIdleCutoff,
  tokenSpentAt,
} from './sessions.ts';

const now = new Date('2026-11-22T10:00:00.000Z');
const later = (ms: number): Date => new Date(now.getTime() + ms);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('session lifetime (security §5.1)', () => {
  const session = { ...newSessionTimes(now), revokedAt: null };

  it('starts now and ends after 30 days at the latest', () => {
    expect(newSessionTimes(now)).toEqual({
      createdAt: now,
      lastSeenAt: now,
      expiresAt: later(30 * DAY),
    });
  });

  it('is active until it has been idle for 7 days', () => {
    expect(isSessionActive(session, later(7 * DAY - 1))).toBe(true);
    expect(isSessionActive(session, later(7 * DAY))).toBe(false);
  });

  it('ends after 30 days however often it is used', () => {
    const busy = { ...session, lastSeenAt: later(30 * DAY - MINUTE) };

    expect(isSessionActive(busy, later(30 * DAY - 1))).toBe(true);
    expect(isSessionActive(busy, later(30 * DAY))).toBe(false);
  });

  it('ends when revoked', () => {
    expect(isSessionActive({ ...session, revokedAt: now }, later(1))).toBe(false);
  });

  it('records use at most every five minutes', () => {
    expect(needsTouch(session, later(5 * MINUTE - 1))).toBe(false);
    expect(needsTouch(session, later(5 * MINUTE))).toBe(true);
  });

  it('gives the oldest last use an active session can have', () => {
    expect(sessionIdleCutoff(later(7 * DAY))).toEqual(now);
  });
});

describe('emailed tokens', () => {
  it('last 24 hours for email verification and 60 minutes for a password reset', () => {
    expect(emailedTokenExpiry('email_verification', now)).toEqual(later(DAY));
    expect(emailedTokenExpiry('password_reset', now)).toEqual(later(HOUR));
  });

  it('are usable once, for their own purpose, before they expire', () => {
    const token = { kind: 'password_reset' as const, expiresAt: later(HOUR), usedAt: null };

    expect(isEmailedTokenUsable(token, 'password_reset', later(HOUR - 1))).toBe(true);
    expect(isEmailedTokenUsable(token, 'password_reset', later(HOUR))).toBe(false);
    expect(isEmailedTokenUsable(token, 'email_verification', now)).toBe(false);
    expect(isEmailedTokenUsable({ ...token, usedAt: now }, 'password_reset', now)).toBe(false);
  });
});

describe('retention of ended sessions and spent tokens (security §9)', () => {
  const session = { ...newSessionTimes(now), revokedAt: null };

  it('dates the end of a session: revoked, idle or expired, whichever came first', () => {
    expect(sessionEndedAt(session, later(DAY))).toBeNull();
    expect(sessionEndedAt({ ...session, revokedAt: later(HOUR) }, later(DAY))).toEqual(later(HOUR));
    expect(sessionEndedAt(session, later(8 * DAY))).toEqual(later(7 * DAY));
    expect(sessionEndedAt({ ...session, lastSeenAt: later(29 * DAY) }, later(31 * DAY))).toEqual(
      later(30 * DAY),
    );
  });

  it('dates when a token was spent: used, or else expired', () => {
    const token = { kind: 'password_reset', expiresAt: later(HOUR), usedAt: null } as const;

    expect(tokenSpentAt(token)).toEqual(later(HOUR));
    expect(tokenSpentAt({ ...token, usedAt: later(MINUTE) })).toEqual(later(MINUTE));
  });

  it('keeps ended sessions 30 days and spent tokens one day', () => {
    expect(retentionCutoffs(now)).toEqual({
      sessionsEndedBefore: later(-30 * DAY),
      tokensSpentBefore: later(-DAY),
      signInsBefore: later(-90 * DAY),
      devicesSeenBefore: later(-180 * DAY),
    });
  });
});
