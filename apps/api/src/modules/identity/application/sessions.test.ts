import { describe, expect, it } from 'vitest';

import { HUMAN, identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import { SignUp } from './registration.ts';
import {
  AuthenticateSession,
  ListSessions,
  RevokeOtherSessions,
  RevokeSession,
  SignIn,
  type SignInInput,
  SignOut,
} from './sessions.ts';

const IP = '192.0.2.10';
const PASSWORD = 'correct horse battery';
const credentials: SignInInput = {
  email: 'ada@example.com',
  password: PASSWORD,
  ip: IP,
  userAgent: 'Test/1.0',
};

async function withAccount(): Promise<IdentityTestbed> {
  const bed = identityTestbed();
  await new SignUp(bed.deps).execute({
    email: 'ada@example.com',
    password: PASSWORD,
    name: 'Ada',
    ip: '198.51.100.1',
  });
  return bed;
}

async function signIn(bed: IdentityTestbed, input: Partial<SignInInput> = {}): Promise<string> {
  const result = await new SignIn(bed.deps).execute({ ...credentials, ...input });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.session.token;
}

describe('SignIn (IDN-002)', () => {
  it('starts a 30-day session whose token is stored only as a hash', async () => {
    const bed = await withAccount();

    const result = await new SignIn(bed.deps).execute(credentials);

    if (!result.ok) throw new Error('sign-in failed');
    const { user, session } = result.value;
    expect(user.email).toBe('ada@example.com');
    expect(session.expiresAt).toEqual(new Date('2026-12-22T10:00:00.000Z'));
    expect(bed.store.sessions.get(session.id)).toMatchObject({
      userId: user.id,
      tokenHash: `hash(${session.token})`,
      ip: IP,
      userAgent: 'Test/1.0',
      revokedAt: null,
    });
    expect(bed.store.users.get(user.id)?.lastSignInAt).toEqual(bed.clock.now());
  });

  it('gives an unknown email, a wrong password and a disabled account the same answer', async () => {
    const bed = await withAccount();
    const signInUseCase = new SignIn(bed.deps);

    const unknown = await signInUseCase.execute({ ...credentials, email: 'eve@example.com' });
    const wrong = await signInUseCase.execute({ ...credentials, password: 'not the password' });
    const [user] = bed.store.users.values();
    if (user === undefined) throw new Error('no user');
    bed.store.users.set(user.id, { ...user, status: 'disabled' });
    const disabled = await signInUseCase.execute(credentials);

    expect(unknown).toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
    expect(wrong).toEqual(unknown);
    expect(disabled).toEqual(unknown);
    // The unknown email was checked against the decoy, taking the same time as a real hash.
    expect(bed.verifications[0]).toBeNull();
  });

  it('audits each sign-in and each failed one, with no password (security §12)', async () => {
    const bed = await withAccount();
    const signInUseCase = new SignIn(bed.deps);

    const signedIn = await signInUseCase.execute(credentials);
    await signInUseCase.execute({ ...credentials, password: 'not the password' });
    await signInUseCase.execute({ ...credentials, email: 'eve@example.com' });

    if (!signedIn.ok) throw new Error('sign-in failed');
    const { user, session } = signedIn.value;
    const now = bed.clock.now();
    expect(bed.store.audited).toEqual([
      {
        action: 'user.signed_in',
        actorId: user.id,
        resourceType: 'session',
        resourceId: session.id,
        summary: { method: 'password' },
        occurredAt: now,
      },
      {
        action: 'user.sign_in_failed',
        actorId: null,
        resourceType: 'user',
        resourceId: user.id,
        summary: { reason: 'wrong_password' },
        occurredAt: now,
      },
      {
        action: 'user.sign_in_failed',
        actorId: null,
        resourceType: 'user',
        resourceId: null,
        summary: { reason: 'unknown_account' },
        occurredAt: now,
      },
    ]);
    expect(JSON.stringify(bed.store.audited)).not.toContain('not the password');
  });

  it('replaces the session the request carried, against session fixation', async () => {
    const bed = await withAccount();
    const first = await signIn(bed);

    const second = await signIn(bed, { presentedToken: first });

    const authenticate = new AuthenticateSession(bed.deps);
    await expect(authenticate.execute(first)).resolves.toMatchObject({ ok: false });
    await expect(authenticate.execute(second)).resolves.toMatchObject({ ok: true });
  });

  it('slows down after failures and asks for a bot challenge after three', async () => {
    const bed = await withAccount();
    const signInUseCase = new SignIn(bed.deps);
    const wrong = { ...credentials, password: 'not the password' };

    await signInUseCase.execute(wrong);
    await signInUseCase.execute(wrong);
    await signInUseCase.execute(wrong);
    bed.clock.advance(60_000);
    const unchallenged = await signInUseCase.execute(credentials);
    const challenged = await signInUseCase.execute({ ...credentials, challengeToken: HUMAN });

    expect(bed.delays).toEqual([0, 0, 500, 1_000, 1_000]);
    expect(unchallenged).toMatchObject({
      ok: false,
      error: { issues: [{ path: 'challengeToken', code: 'challenge_required' }] },
    });
    expect(challenged.ok).toBe(true);
  });

  it('forgets the account’s failures after a success', async () => {
    const bed = await withAccount();
    const signInUseCase = new SignIn(bed.deps);

    await signInUseCase.execute({ ...credentials, password: 'not the password' });
    await signInUseCase.execute({ ...credentials, password: 'not the password' });
    await signInUseCase.execute(credentials);

    await expect(
      bed.limiter.failures({ action: 'sign_in', scope: 'account', value: 'ada@example.com' }),
    ).resolves.toBe(0);
  });

  it('allows five attempts a minute on one account, from any IP', async () => {
    const bed = await withAccount();
    const results = [];
    for (let index = 0; index < 6; index += 1) {
      results.push(
        await new SignIn(bed.deps).execute({ ...credentials, ip: `203.0.113.${String(index)}` }),
      );
    }

    expect(results.slice(0, 5).every((result) => result.ok)).toBe(true);
    expect(results[5]).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
  });

  it('upgrades a hash made with older parameters', async () => {
    const bed = await withAccount();
    const [user] = bed.store.users.values();
    if (user === undefined) throw new Error('no user');
    bed.store.users.set(user.id, { ...user, passwordHash: `legacy:${PASSWORD}` });

    await signIn(bed);

    expect(bed.store.users.get(user.id)?.passwordHash).toBe(`fake:${PASSWORD}`);
  });
});

describe('AuthenticateSession', () => {
  it('refuses a missing, unknown, idle, expired or revoked session', async () => {
    const bed = await withAccount();
    const authenticate = new AuthenticateSession(bed.deps);
    const token = await signIn(bed);

    await expect(authenticate.execute(undefined)).resolves.toMatchObject({
      ok: false,
      error: { code: 'unauthenticated' },
    });
    await expect(authenticate.execute('unknown')).resolves.toMatchObject({ ok: false });

    bed.clock.advance(7 * 24 * 3_600_000);
    await expect(authenticate.execute(token)).resolves.toMatchObject({ ok: false });

    const busy = await signIn(bed);
    for (let day = 0; day < 30; day += 1) {
      bed.clock.advance(24 * 3_600_000);
      if (day < 29) await expect(authenticate.execute(busy)).resolves.toMatchObject({ ok: true });
    }
    await expect(authenticate.execute(busy)).resolves.toMatchObject({ ok: false });

    const revoked = await signIn(bed);
    await new SignOut(bed.deps).execute(revoked);
    await expect(authenticate.execute(revoked)).resolves.toMatchObject({ ok: false });
  });

  it('records use at most every five minutes', async () => {
    const bed = await withAccount();
    const authenticate = new AuthenticateSession(bed.deps);
    const token = await signIn(bed);
    const started = bed.clock.now();

    bed.clock.advance(60_000);
    const early = await authenticate.execute(token);
    bed.clock.advance(4 * 60_000);
    const late = await authenticate.execute(token);

    expect(early.ok && early.value.session.lastSeenAt).toEqual(started);
    expect(late.ok && late.value.session.lastSeenAt).toEqual(bed.clock.now());
  });
});

describe('session management (IDN-002)', () => {
  it('lists the caller’s active sessions, newest use first, marking the current one', async () => {
    const bed = await withAccount();
    await signIn(bed, { userAgent: 'Phone' });
    bed.clock.advance(60_000);
    const current = await signIn(bed, { userAgent: 'Laptop' });
    const auth = await new AuthenticateSession(bed.deps).execute(current);
    if (!auth.ok) throw new Error('not signed in');

    const sessions = await new ListSessions(bed.deps).execute(auth.value);

    expect(sessions.map(({ userAgent, current: isCurrent }) => [userAgent, isCurrent])).toEqual([
      ['Laptop', true],
      ['Phone', false],
    ]);
  });

  it('revokes one of the caller’s sessions, and nobody else’s', async () => {
    const bed = await withAccount();
    await new SignUp(bed.deps).execute({
      email: 'eve@example.com',
      password: 'another long password',
      name: 'Eve',
      ip: '198.51.100.2',
    });
    const other = await signIn(bed, { userAgent: 'Phone' });
    const current = await signIn(bed);
    const eve = await signIn(bed, { email: 'eve@example.com', password: 'another long password' });
    const authenticate = new AuthenticateSession(bed.deps);
    const auth = await authenticate.execute(current);
    const eveAuth = await authenticate.execute(eve);
    const otherAuth = await authenticate.execute(other);
    if (!auth.ok || !eveAuth.ok || !otherAuth.ok) throw new Error('not signed in');
    const revoke = new RevokeSession(bed.deps);

    await expect(revoke.execute(auth.value, eveAuth.value.session.id)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(revoke.execute(auth.value, otherAuth.value.session.id)).resolves.toEqual({
      ok: true,
      value: { wasCurrent: false },
    });
    await expect(revoke.execute(auth.value, auth.value.session.id)).resolves.toEqual({
      ok: true,
      value: { wasCurrent: true },
    });
    await expect(authenticate.execute(eve)).resolves.toMatchObject({ ok: true });
    expect(bed.store.audited.filter(({ action }) => action === 'session.revoked')).toEqual([
      expect.objectContaining({
        actorId: auth.value.user.id,
        resourceId: otherAuth.value.session.id,
      }),
      expect.objectContaining({ actorId: auth.value.user.id, resourceId: auth.value.session.id }),
    ]);
  });

  it('revokes every other session of the caller', async () => {
    const bed = await withAccount();
    const others = [await signIn(bed), await signIn(bed)];
    const current = await signIn(bed);
    const authenticate = new AuthenticateSession(bed.deps);
    const auth = await authenticate.execute(current);
    if (!auth.ok) throw new Error('not signed in');

    await new RevokeOtherSessions(bed.deps).execute(auth.value);

    for (const token of others) {
      await expect(authenticate.execute(token)).resolves.toMatchObject({ ok: false });
    }
    await expect(authenticate.execute(current)).resolves.toMatchObject({ ok: true });
    expect(bed.store.audited.at(-1)).toEqual({
      action: 'user.other_sessions_revoked',
      actorId: auth.value.user.id,
      resourceType: 'user',
      resourceId: auth.value.user.id,
      occurredAt: bed.clock.now(),
    });
  });

  it('audits a sign-out that ends a session', async () => {
    const bed = await withAccount();
    const token = await signIn(bed);
    const auth = await new AuthenticateSession(bed.deps).execute(token);
    if (!auth.ok) throw new Error('not signed in');

    await new SignOut(bed.deps).execute(token);
    await new SignOut(bed.deps).execute(token);

    expect(bed.store.audited.filter(({ action }) => action === 'user.signed_out')).toEqual([
      {
        action: 'user.signed_out',
        actorId: auth.value.user.id,
        resourceType: 'session',
        resourceId: auth.value.session.id,
        occurredAt: bed.clock.now(),
      },
    ]);
  });

  it('signs out without a session, changing nothing', async () => {
    const bed = await withAccount();

    await expect(new SignOut(bed.deps).execute(undefined)).resolves.toBeUndefined();
    await expect(new SignOut(bed.deps).execute('unknown')).resolves.toBeUndefined();
    expect(bed.store.audited).toEqual([]);
  });
});
