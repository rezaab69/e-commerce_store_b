import { describe, expect, it } from 'vitest';

import {
  emailedTokenExpiry,
  isEmailedTokenUsable,
  isSessionActive,
  needsTouch,
  newSessionTimes,
  sessionIdleCutoff,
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
