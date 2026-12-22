import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  canMove,
  isOpen,
  ledgerEntryOf,
  nextCheckAfter,
  type SessionStatus,
  SESSION_STATUSES,
} from './session.ts';

describe('the states of a payment session (commerce flows §5.2)', () => {
  it.each<[SessionStatus, SessionStatus[]]>([
    ['pending', ['requires_action', 'authorized', 'captured', 'failed', 'canceled', 'expired']],
    ['requires_action', ['authorized', 'captured', 'failed', 'canceled', 'expired']],
    ['authorized', ['captured', 'failed', 'canceled', 'expired']],
    ['captured', []],
    ['failed', []],
    ['canceled', []],
    ['expired', []],
  ])('%s moves to %j and nowhere else', (from, allowed) => {
    expect(SESSION_STATUSES.filter((to) => canMove(from, to))).toEqual(allowed);
  });

  it('never returns to a state it left, whatever arrives and in whatever order', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...SESSION_STATUSES)), (reported) => {
        let status: SessionStatus = 'pending';
        const seen = new Set<SessionStatus>([status]);
        for (const next of reported) {
          if (!canMove(status, next)) continue;
          expect(seen.has(next)).toBe(false);
          seen.add(next);
          status = next;
        }
        // A captured payment stays captured.
        if (seen.has('captured')) expect(status).toBe('captured');
      }),
    );
  });

  it('is open while its outcome is not known', () => {
    expect(SESSION_STATUSES.filter(isOpen)).toEqual(['pending', 'requires_action']);
  });
});

describe('what a move leaves in the ledger', () => {
  it.each<[SessionStatus, SessionStatus, ReturnType<typeof ledgerEntryOf>]>([
    ['pending', 'requires_action', null],
    ['requires_action', 'authorized', { kind: 'authorization', status: 'success' }],
    ['authorized', 'captured', { kind: 'capture', status: 'success' }],
    ['requires_action', 'captured', { kind: 'sale', status: 'success' }],
    ['requires_action', 'failed', { kind: 'authorization', status: 'failure' }],
    ['authorized', 'failed', { kind: 'capture', status: 'failure' }],
    ['authorized', 'canceled', { kind: 'void', status: 'success' }],
    ['requires_action', 'canceled', null],
    ['requires_action', 'expired', null],
    ['authorized', 'expired', { kind: 'void', status: 'success' }],
  ])('%s to %s', (from, to, entry) => {
    expect(ledgerEntryOf(from, to)).toEqual(entry);
  });
});

describe('when a provider is asked about an open payment', () => {
  const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 12, minutes));
  const session = { createdAt: at(0), expiresAt: at(30) };

  it('asks often at first, then less often, and once just after the end', () => {
    expect(nextCheckAfter(session, at(1))).toBe(60_000);
    expect(nextCheckAfter(session, at(10))).toBe(300_000);
    expect(nextCheckAfter(session, at(28))).toBe(121_000);
    expect(nextCheckAfter(session, at(31))).toBe(1_000);
  });
});
