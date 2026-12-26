import { type Uuid, unwrap } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { totpCode, totpStep } from './totp.ts';
import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import type { Authenticated } from './sessions.ts';
import { createIdentityUseCases, type IdentityUseCases } from './use-cases.ts';

const EMAIL = 'ada@example.com';
const PASSWORD = 'correct horse battery';
const MINUTE = 60_000;

const request = { ip: '203.0.113.7', userAgent: 'Firefox', deviceToken: 'known-browser' };

let w: IdentityTestbed;
let useCases: IdentityUseCases;
let userId: Uuid;

beforeEach(async () => {
  w = identityTestbed();
  useCases = createIdentityUseCases(w.deps);
  unwrap(await useCases.signUp.execute({ email: EMAIL, password: PASSWORD, name: 'Ada', ip: 'x' }));
  userId = [...w.store.users.keys()][0]!;
  w.emailRequests.length = 0;
});

const signIn = async (password = PASSWORD) =>
  useCases.signIn.execute({ email: EMAIL, password, ...request });

const authenticated = async (token: string): Promise<Authenticated> =>
  unwrap(await useCases.authenticate.execute(token));

/** The code the app shows now. */
const codeOf = (secret: string): string => totpCode(secret, totpStep(w.clock.now()));

/** Signs in and sets the app up; the session, the app's secret and the recovery codes. */
async function setUp(): Promise<{
  readonly token: string;
  readonly auth: Authenticated;
  readonly secret: string;
  readonly codes: readonly string[];
}> {
  const { session } = unwrap(await signIn());
  const auth = await authenticated(session.token);
  const { secret } = unwrap(await useCases.enrollSecondFactor.execute(auth));
  const codes = unwrap(await useCases.confirmSecondFactor.execute(auth, codeOf(secret)));
  w.clock.advance(MINUTE);
  return { token: session.token, auth: await authenticated(session.token), secret, codes };
}

const complete = (presentedToken: string | undefined, code: string) =>
  useCases.completeSignIn.execute({ ...request, presentedToken, code });

describe('setting up an authenticator app (IDN-009)', () => {
  it('asks for nothing until a first code confirmed it', async () => {
    const auth = await authenticated(unwrap(await signIn()).session.token);
    const { uri } = unwrap(await useCases.enrollSecondFactor.execute(auth));

    expect(uri).toContain('otpauth://totp/StoreBuilder:ada%40example.com?secret=');
    expect(unwrap(await signIn()).awaitsCode).toBe(false);
    await expect(useCases.confirmSecondFactor.execute(auth, '000000')).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'code', code: 'incorrect' }] },
    });
  });

  it('gives ten recovery codes, ends the other sessions and tells the owner', async () => {
    const other = unwrap(await signIn()).session.token;
    const { codes, auth } = await setUp();

    expect(new Set(codes).size).toBe(10);
    expect(auth.user.hasSecondFactor).toBe(true);
    expect(auth.session.mfaAt).not.toBeNull();
    await expect(useCases.authenticate.execute(other)).resolves.toMatchObject({ ok: false });
    expect(w.emailRequests).toContainEqual({ kind: 'mfa_enabled', userId });
    expect(w.store.audited.map(({ action }) => action)).toContain('user.mfa_enabled');
    await expect(useCases.getAccountSecurity.execute(auth)).resolves.toMatchObject({
      recoveryCodesLeft: 10,
    });
  });

  it('does not replace an app that is set up', async () => {
    const { auth, secret } = await setUp();

    await expect(useCases.enrollSecondFactor.execute(auth)).resolves.toMatchObject({
      error: { code: 'conflict' },
    });
    await expect(useCases.confirmSecondFactor.execute(auth, codeOf(secret))).resolves.toMatchObject(
      { error: { code: 'conflict' } },
    );
  });
});

describe('signing in with a second factor', () => {
  it('needs the code, and gives a new session for it', async () => {
    const { secret } = await setUp();
    const first = unwrap(await signIn());
    expect(first).toMatchObject({ awaitsCode: true, device: null });

    const second = unwrap(await complete(first.session.token, codeOf(secret)));

    expect(second.awaitsCode).toBe(false);
    expect(second.session.token).not.toBe(first.session.token);
    expect((await authenticated(second.session.token)).session.mfaAt).toEqual(w.clock.now());
    await expect(complete(first.session.token, codeOf(secret))).resolves.toMatchObject({
      error: { code: 'unauthenticated' },
    });
  });

  it('opens nothing with the password alone', async () => {
    await setUp();
    const { token } = unwrap(await signIn()).session;

    await expect(useCases.authenticate.execute(token)).resolves.toMatchObject({
      error: { code: 'unauthenticated' },
    });
    const { auth } = { auth: await authenticated((await completeWithRecovery(token)).token) };
    const listed = await useCases.listSessions.execute(auth);
    expect(listed.every(({ pendingUntil }) => pendingUntil === null)).toBe(true);
  });

  async function completeWithRecovery(token: string): Promise<{ readonly token: string }> {
    const codes = await recoveryCodes();
    return unwrap(await complete(token, codes[0] ?? '')).session;
  }

  async function recoveryCodes(): Promise<readonly string[]> {
    const live = [...w.store.sessions.values()].find(
      ({ mfaAt, revokedAt }) => mfaAt !== null && revokedAt === null,
    );
    const token = live?.tokenHash.slice('hash('.length, -1) ?? '';
    return unwrap(await useCases.replaceRecoveryCodes.execute(await authenticated(token)));
  }

  it('waits ten minutes for the code', async () => {
    const { secret } = await setUp();
    const { token } = unwrap(await signIn()).session;
    w.clock.advance(10 * MINUTE);

    await expect(complete(token, codeOf(secret))).resolves.toMatchObject({
      error: { code: 'unauthenticated' },
    });
  });

  it('takes no code without a sign-in that waits for one', async () => {
    const { token, secret } = await setUp();

    for (const presented of [undefined, 'made-up', token]) {
      await expect(complete(presented, codeOf(secret))).resolves.toMatchObject({
        error: { code: 'unauthenticated' },
      });
    }
  });

  it('takes a code of the app once', async () => {
    const { secret } = await setUp();
    const code = codeOf(secret);
    unwrap(await complete(unwrap(await signIn()).session.token, code));

    await expect(complete(unwrap(await signIn()).session.token, code)).resolves.toMatchObject({
      error: { issues: [{ code: 'incorrect' }] },
    });
  });

  it('refuses to be guessed: five codes a minute, twenty an hour', async () => {
    const { secret } = await setUp();
    w.clock.advance(60 * MINUTE);
    let refused = 0;
    for (let minute = 0; minute < 8; minute += 1) {
      const { token } = unwrap(await signIn()).session;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const answer = await complete(token, '000000');
        if (!answer.ok && answer.error.code === 'rate_limited') refused += 1;
      }
      w.clock.advance(MINUTE + 1_000);
    }
    // Forty-eight attempts, of which twenty were checked.
    expect(refused).toBe(28);
    const { token } = unwrap(await signIn()).session;
    await expect(complete(token, codeOf(secret))).resolves.toMatchObject({
      error: { code: 'rate_limited' },
    });
  });

  it('keeps wrong codes in the history and the audit log', async () => {
    const { auth } = await setUp();
    await complete(unwrap(await signIn()).session.token, '000000');

    const [latest] = await useCases.listSignIns.execute(auth);
    expect(latest).toMatchObject({ outcome: 'wrong_code', method: 'app_code', ip: request.ip });
    expect(w.store.audited.at(-1)).toMatchObject({ summary: { reason: 'wrong_code' } });
  });
});

describe('recovery codes', () => {
  it('open the account once each, however typed, and tell the owner', async () => {
    const { codes } = await setUp();
    const code = codes[3] ?? '';
    const typed = ` ${code.replace('-', ' ').toLowerCase()} `;

    unwrap(await complete(unwrap(await signIn()).session.token, typed));

    expect(w.emailRequests).toContainEqual({ kind: 'recovery_code_used', userId });
    await expect(complete(unwrap(await signIn()).session.token, code)).resolves.toMatchObject({
      error: { issues: [{ code: 'incorrect' }] },
    });
  });

  it('stop working when new ones are made', async () => {
    const { auth, codes } = await setUp();
    const fresh = unwrap(await useCases.replaceRecoveryCodes.execute(auth));

    const { token } = unwrap(await signIn()).session;
    await expect(complete(token, codes[0] ?? '')).resolves.toMatchObject({ ok: false });
    await expect(complete(token, fresh[0] ?? '')).resolves.toMatchObject({ ok: true });
  });

  it('are not stored as they are', async () => {
    const { codes } = await setUp();
    const stored = [...(w.store.factors.get(userId)?.codes.keys() ?? [])];

    expect(stored).toHaveLength(10);
    expect(stored.some((hash) => codes.includes(hash))).toBe(false);
  });
});

describe('proving again who one is (step-up)', () => {
  it('is needed fifteen minutes after signing in', async () => {
    const { token } = unwrap(await signIn()).session;
    const auth = await authenticated(token);
    w.clock.advance(15 * MINUTE);

    await expect(useCases.enrollSecondFactor.execute(auth)).resolves.toMatchObject({
      error: { code: 'reauthentication_required', meta: { method: 'password' } },
    });
    unwrap(await useCases.reauthenticate.execute(auth, { password: PASSWORD }));
    await expect(
      useCases.enrollSecondFactor.execute(await authenticated(token)),
    ).resolves.toMatchObject({ ok: true });
  });

  it('refuses a wrong password, and limits the attempts', async () => {
    const auth = await authenticated(unwrap(await signIn()).session.token);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        useCases.reauthenticate.execute(auth, { password: 'wrong' }),
      ).resolves.toMatchObject({ error: { issues: [{ path: 'password', code: 'incorrect' }] } });
    }
    await expect(
      useCases.reauthenticate.execute(auth, { password: PASSWORD }),
    ).resolves.toMatchObject({ error: { code: 'rate_limited' } });
  });

  it('does not take the password where there is a second factor', async () => {
    const { auth, token, secret } = await setUp();
    w.clock.advance(20 * MINUTE);

    await expect(useCases.disableSecondFactor.execute(auth)).resolves.toMatchObject({
      error: { code: 'reauthentication_required', meta: { method: 'code' } },
    });
    await expect(
      useCases.reauthenticate.execute(auth, { password: PASSWORD }),
    ).resolves.toMatchObject({ error: { issues: [{ path: 'code' }] } });
    unwrap(await useCases.reauthenticate.execute(auth, { code: codeOf(secret) }));

    unwrap(await useCases.disableSecondFactor.execute(await authenticated(token)));
    expect(unwrap(await signIn()).awaitsCode).toBe(false);
    expect(w.emailRequests).toContainEqual({ kind: 'mfa_disabled', userId });
  });

  it('keeps the second factor when the password is reset', async () => {
    await setUp();
    unwrap(await useCases.requestPasswordReset.execute({ email: EMAIL, ip: 'x' }));
    await useCases.issueAccountEmail.execute({ kind: 'password_reset', userId });
    const token = w.sentEmails.at(-1)?.link.split('token=')[1] ?? '';
    unwrap(await useCases.resetPassword.execute({ token, password: 'a new long one', ip: 'x' }));

    expect(unwrap(await signIn('a new long one')).awaitsCode).toBe(true);
  });
});

describe('new browsers', () => {
  it('are told to the owner, except the first of all', async () => {
    unwrap(await signIn());
    expect(w.emailRequests).toEqual([]);
    unwrap(await signIn());
    expect(w.emailRequests).toEqual([]);

    const elsewhere = { ...request, deviceToken: undefined, userAgent: 'Chrome' };
    unwrap(await useCases.signIn.execute({ email: EMAIL, password: PASSWORD, ...elsewhere }));

    const [email] = w.emailRequests;
    expect(email).toMatchObject({ kind: 'new_device', userId });
    await useCases.issueAccountEmail.execute({
      kind: 'new_device',
      userId,
      signInId: email?.signInId,
    });
    expect(w.sentEmails.at(-1)).toMatchObject({
      link: 'https://admin.test/account/security',
      signIn: { userAgent: 'Chrome', ip: request.ip },
    });
  });
});
