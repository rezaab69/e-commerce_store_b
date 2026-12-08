import { describe, expect, it } from 'vitest';

import {
  BREACHED_PASSWORD,
  identityTestbed,
  type IdentityTestbed,
} from '../test-support/testbed.ts';
import { IssueAccountEmail } from './account-emails.ts';
import { RequestPasswordReset, ResetPassword } from './password-reset.ts';
import { SignUp } from './registration.ts';
import { AuthenticateSession, SignIn } from './sessions.ts';

const IP = '192.0.2.10';
const EMAIL = 'ada@example.com';
const OLD_PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a new and longer password';

async function withAccount(): Promise<IdentityTestbed> {
  const bed = identityTestbed();
  await new SignUp(bed.deps).execute({ email: EMAIL, password: OLD_PASSWORD, name: 'Ada', ip: IP });
  return bed;
}

/** Asks for a reset and lets the worker send it; returns the token in the link. */
async function resetToken(bed: IdentityTestbed): Promise<string> {
  await new RequestPasswordReset(bed.deps).execute({ email: EMAIL, ip: IP });
  const request = bed.emailRequests.at(-1);
  if (request?.kind !== 'password_reset') throw new Error('no reset email requested');
  await new IssueAccountEmail(bed.deps).execute(request);
  return bed.sentEmails.at(-1)?.link.split('#token=')[1] ?? '';
}

async function session(bed: IdentityTestbed, password: string): Promise<string | null> {
  const result = await new SignIn(bed.deps).execute({
    email: EMAIL,
    password,
    ip: '203.0.113.9',
    userAgent: null,
  });
  return result.ok ? result.value.session.token : null;
}

describe('RequestPasswordReset (IDN-003)', () => {
  it('asks for a reset email only for an active account, answering the same either way', async () => {
    const bed = await withAccount();
    const request = new RequestPasswordReset(bed.deps);
    const before = bed.emailRequests.length;

    const known = await request.execute({ email: 'ADA@example.com', ip: IP });
    const unknown = await request.execute({ email: 'eve@example.com', ip: IP });

    expect(known).toEqual({ ok: true, value: undefined });
    expect(unknown).toEqual(known);
    expect(bed.emailRequests.slice(before).map((entry) => entry.kind)).toEqual(['password_reset']);
  });

  it('sends a link valid for 60 minutes', async () => {
    const bed = await withAccount();

    const token = await resetToken(bed);

    expect(bed.sentEmails.at(-1)?.link).toBe(`https://admin.test/reset-password#token=${token}`);
    expect(
      [...bed.store.tokens.values()].find((row) => row.tokenHash === `hash(${token})`),
    ).toMatchObject({ kind: 'password_reset', expiresAt: new Date('2026-11-22T11:00:00.000Z') });
  });
});

describe('ResetPassword (IDN-003)', () => {
  it('sets the new password and ends every session', async () => {
    const bed = await withAccount();
    const signedIn = await session(bed, OLD_PASSWORD);
    const token = await resetToken(bed);

    const result = await new ResetPassword(bed.deps).execute({
      token,
      password: NEW_PASSWORD,
      ip: IP,
    });

    expect(result).toEqual({ ok: true, value: undefined });
    await expect(new AuthenticateSession(bed.deps).execute(signedIn ?? '')).resolves.toMatchObject({
      ok: false,
    });
    expect(await session(bed, OLD_PASSWORD)).toBeNull();
    expect(await session(bed, NEW_PASSWORD)).not.toBeNull();
    const userId = [...bed.store.users.keys()][0];
    expect(bed.store.audited.filter(({ action }) => action === 'user.password_reset')).toEqual([
      {
        action: 'user.password_reset',
        actorId: userId,
        resourceType: 'user',
        resourceId: userId,
        occurredAt: bed.clock.now(),
      },
    ]);
  });

  it('proves the address belongs to the user, so it counts as verified', async () => {
    const bed = await withAccount();
    const token = await resetToken(bed);

    await new ResetPassword(bed.deps).execute({ token, password: NEW_PASSWORD, ip: IP });

    expect([...bed.store.users.values()][0]?.emailVerifiedAt).toEqual(bed.clock.now());
  });

  it('accepts a link once, and not after 60 minutes', async () => {
    const bed = await withAccount();
    const reset = new ResetPassword(bed.deps);
    const used = await resetToken(bed);
    await reset.execute({ token: used, password: NEW_PASSWORD, ip: IP });
    const late = await resetToken(bed);
    bed.clock.advance(60 * 60_000);

    for (const token of [used, late, 'forged']) {
      await expect(reset.execute({ token, password: NEW_PASSWORD, ip: IP })).resolves.toMatchObject(
        {
          ok: false,
          error: { issues: [{ path: 'token', code: 'invalid_token' }] },
        },
      );
    }
  });

  it('only the newest link works', async () => {
    const bed = await withAccount();
    const first = await resetToken(bed);
    const second = await resetToken(bed);
    const reset = new ResetPassword(bed.deps);

    await expect(
      reset.execute({ token: first, password: NEW_PASSWORD, ip: IP }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      reset.execute({ token: second, password: NEW_PASSWORD, ip: IP }),
    ).resolves.toMatchObject({ ok: true });
  });

  it('refuses a breached password and keeps the link usable', async () => {
    const bed = await withAccount();
    const token = await resetToken(bed);
    const reset = new ResetPassword(bed.deps);

    await expect(
      reset.execute({ token, password: BREACHED_PASSWORD, ip: IP }),
    ).resolves.toMatchObject({
      ok: false,
      error: { issues: [{ path: 'password', code: 'breached_password' }] },
    });
    await expect(reset.execute({ token, password: NEW_PASSWORD, ip: IP })).resolves.toMatchObject({
      ok: true,
    });
  });

  it('forgets the failed sign-ins of the account', async () => {
    const bed = await withAccount();
    await session(bed, 'not the password');
    const token = await resetToken(bed);

    await new ResetPassword(bed.deps).execute({ token, password: NEW_PASSWORD, ip: IP });

    await expect(
      bed.limiter.failures({ action: 'sign_in', scope: 'account', value: EMAIL }),
    ).resolves.toBe(0);
  });
});
