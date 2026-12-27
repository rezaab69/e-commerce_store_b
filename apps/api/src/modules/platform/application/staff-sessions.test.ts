import type { PlatformRole } from '@sb/contracts';
import { appError, createUuidV7Generator, err, manualClock, ok, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type StaffSession, StaffSessions } from './staff-sessions.ts';

const ids = createUuidV7Generator();
const REFUSAL = appError('unauthenticated', 'Wrong password.');
const VISITOR = { ip: '192.0.2.1', userAgent: null };

function setup() {
  const clock = manualClock('2026-12-26T09:00:00.000Z');
  const ada = { id: ids.next(), email: 'ada@example.com' };
  const roles = new Map<Uuid, PlatformRole>([[ada.id, 'support']]);
  const rows = new Map<string, StaffSession>();
  const audited: string[] = [];
  let isActive = true;
  let next = 0;
  const change = (id: Uuid, changes: Partial<StaffSession>) => {
    for (const [hash, row] of rows) if (row.id === id) rows.set(hash, { ...row, ...changes });
  };
  const sessions = new StaffSessions({
    accounts: {
      find: (id) => Promise.resolve(isActive && id === ada.id ? ada : null),
      checkCode: (_id, code) =>
        Promise.resolve(code === '123456' ? ok(undefined) : err(appError('conflict', 'Wrong'))),
    },
    repository: {
      find: (hash) => Promise.resolve(rows.get(hash) ?? null),
      touch: (id, lastSeenAt) => {
        change(id, { lastSeenAt });
        return Promise.resolve();
      },
      roleOf: (id) => Promise.resolve(roles.get(id) ?? null),
      transaction: (work) =>
        work({
          insert: ({ tokenHash, ...session }) => {
            rows.set(tokenHash, session);
            return Promise.resolve();
          },
          end: (id, endedAt) => {
            change(id, { endedAt });
            return Promise.resolve();
          },
          forget: (before) => {
            for (const [hash, row] of rows) if (row.expiresAt < before) rows.delete(hash);
            return Promise.resolve();
          },
          audit: ({ action }) => {
            audited.push(action);
            return Promise.resolve();
          },
        }),
    },
    tokens: {
      create: () => {
        next += 1;
        return { token: `token-${String(next)}`, hash: `#token-${String(next)}` };
      },
      hash: (token) => `#${token}`,
    },
    ids,
    clock,
    refusal: REFUSAL,
  });
  const signIn = async (): Promise<string> => {
    const begun = await sessions.begin(ada.id, VISITOR);
    if (!begun.ok) throw new Error('not begun');
    const done = await sessions.complete(begun.value.token, '123456', VISITOR);
    if (!done.ok) throw new Error('not signed in');
    return done.value.token;
  };
  return {
    ada,
    audited,
    clock,
    roles,
    rows,
    sessions,
    signIn,
    disable: () => {
      isActive = false;
    },
  };
}

describe('signing in to the console (P7.4.1)', () => {
  it('answers an account that is not staff as a wrong password', async () => {
    const { rows, sessions } = setup();
    expect(await sessions.begin(ids.next(), VISITOR)).toEqual({ ok: false, error: REFUSAL });
    expect(rows.size).toBe(0);
  });

  it('opens nothing before the code, and gives another token with it', async () => {
    const { ada, audited, sessions } = setup();
    const begun = await sessions.begin(ada.id, VISITOR);
    const pending = begun.ok ? begun.value.token : '';
    expect((await sessions.resolve(pending)).ok).toBe(false);
    expect((await sessions.complete(pending, '000000', VISITOR)).ok).toBe(false);

    const done = await sessions.complete(pending, '123456', VISITOR);
    expect(done).toMatchObject({ ok: true, value: { account: ada, role: 'support' } });
    const token = done.ok ? done.value.token : '';
    expect(token).not.toBe(pending);
    expect((await sessions.resolve(token)).ok).toBe(true);
    // The first step is used up.
    expect((await sessions.complete(pending, '123456', VISITOR)).ok).toBe(false);
    expect(audited).toEqual(['platform_staff.signed_in']);
  });

  it('asks for the role and the account at every request', async () => {
    const { ada, disable, roles, sessions, signIn } = setup();
    const token = await signIn();
    roles.set(ada.id, 'admin');
    expect(await sessions.resolve(token)).toMatchObject({ value: { role: 'admin' } });
    roles.delete(ada.id);
    expect((await sessions.resolve(token)).ok).toBe(false);
    roles.set(ada.id, 'admin');
    disable();
    expect((await sessions.resolve(token)).ok).toBe(false);
  });

  it('stays open while it is used', async () => {
    const { clock, sessions, signIn } = setup();
    const token = await signIn();
    for (let half = 0; half < 4; half += 1) {
      clock.advance(20 * 60_000);
      expect((await sessions.resolve(token)).ok).toBe(true);
    }
    clock.advance(31 * 60_000);
    expect((await sessions.resolve(token)).ok).toBe(false);
  });

  it('signs out once, and knows no session without a token', async () => {
    const { ada, audited, sessions, signIn } = setup();
    const token = await signIn();
    await sessions.signOut(token);
    await sessions.signOut(token);
    await sessions.signOut(undefined);
    expect((await sessions.resolve(token)).ok).toBe(false);
    expect((await sessions.resolve(undefined)).ok).toBe(false);
    expect((await sessions.complete(undefined, '123456', VISITOR)).ok).toBe(false);
    expect(audited).toEqual(['platform_staff.signed_in', 'platform_staff.signed_out']);
    // Somebody who never gave the code was never in.
    const begun = await sessions.begin(ada.id, VISITOR);
    await sessions.signOut(begun.ok ? begun.value.token : '');
    expect(audited).toHaveLength(2);
  });

  it('forgets sessions that ended months ago', async () => {
    const { clock, rows, signIn } = setup();
    await signIn();
    clock.advance(100 * 24 * 3_600_000);
    await signIn();
    expect(rows.size).toBe(2);
  });
});
