import { describe, expect, it } from 'vitest';

import { completeSession, isWorthATouch, pendingSession, sessionStateOf } from './staff-session.ts';

const AT = new Date('2026-12-26T09:00:00.000Z');
const later = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000);

describe('a session of the console (security §13)', () => {
  it('waits ten minutes for the second factor', () => {
    const session = pendingSession(AT);
    expect(sessionStateOf(session, later(9))).toBe('pending');
    expect(sessionStateOf(session, later(10))).toBe('over');
  });

  it('ends after half an hour of nothing', () => {
    const session = completeSession(AT);
    expect(sessionStateOf(session, later(29))).toBe('open');
    expect(sessionStateOf(session, later(30))).toBe('over');
  });

  it('ends after eight hours, however busy', () => {
    const busy = (at: number) => ({ ...completeSession(AT), lastSeenAt: later(at - 1) });
    expect(sessionStateOf(busy(479), later(479))).toBe('open');
    expect(sessionStateOf(busy(480), later(480))).toBe('over');
  });

  it('is over once it was ended', () => {
    expect(sessionStateOf({ ...completeSession(AT), endedAt: later(1) }, later(2))).toBe('over');
  });

  it('writes down a visit once a minute', () => {
    const session = completeSession(AT);
    expect(isWorthATouch(session, new Date(AT.getTime() + 59_999))).toBe(false);
    expect(isWorthATouch(session, later(1))).toBe(true);
  });
});
