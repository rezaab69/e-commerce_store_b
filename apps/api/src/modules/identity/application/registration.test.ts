import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { BREACHED_PASSWORD, identityTestbed } from '../test-support/testbed.ts';
import { IssueAccountEmail } from './account-emails.ts';
import { ResendVerification, SignUp, VerifyEmail } from './registration.ts';

const IP = '192.0.2.10';
const signUpInput = {
  email: 'ada@example.com',
  password: 'correct horse battery',
  name: 'Ada Lovelace',
  ip: IP,
};

/** Signs Ada up and lets the worker send her verification email; returns the token in it. */
async function signedUp(bed = identityTestbed()): Promise<{ userId: Uuid; token: string }> {
  await new SignUp(bed.deps).execute(signUpInput);
  const request = bed.emailRequests.at(-1);
  if (request === undefined) throw new Error('no email requested');
  await new IssueAccountEmail(bed.deps).execute(request);
  const link = bed.sentEmails.at(-1)?.link ?? '';
  return { userId: request.userId, token: link.split('#token=')[1] ?? '' };
}

describe('SignUp (IDN-001)', () => {
  it('creates an active, unverified account and asks for a verification email', async () => {
    const bed = identityTestbed();

    const result = await new SignUp(bed.deps).execute({ ...signUpInput, locale: 'en-GB' });

    expect(result.ok).toBe(true);
    const [user] = bed.store.users.values();
    expect(user).toMatchObject({
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      locale: 'en',
      status: 'active',
      emailVerifiedAt: null,
      passwordHash: 'fake:correct horse battery',
    });
    expect(bed.emailRequests).toEqual([{ kind: 'verify_email', userId: user?.id }]);
    expect(bed.announcedAccounts).toEqual([
      { userId: user?.id, email: 'ada@example.com', name: 'Ada Lovelace', now: bed.clock.now() },
    ]);
  });

  it('answers a taken email exactly as a new one, and tells the owner by email', async () => {
    const bed = identityTestbed();
    const first = await new SignUp(bed.deps).execute(signUpInput);

    const second = await new SignUp(bed.deps).execute({
      ...signUpInput,
      email: 'ADA@example.com',
      password: 'another long password',
    });

    expect(second).toEqual(first);
    expect(bed.store.users.size).toBe(1);
    expect(bed.announcedAccounts.map((account) => account.email)).toEqual(['ada@example.com']);
    expect([...bed.store.users.values()][0]?.passwordHash).toBe('fake:correct horse battery');
    expect(bed.emailRequests.map((request) => request.kind)).toEqual([
      'verify_email',
      'account_exists',
    ]);
  });

  it('takes invited addresses alone while sign-up is by invitation (P7.10.2)', async () => {
    const bed = identityTestbed();

    const result = await new SignUp(bed.deps).execute({
      ...signUpInput,
      email: 'Uninvited@example.com',
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'by_invitation' } },
    });
    expect(bed.store.users.size).toBe(0);
    expect(bed.emailRequests).toEqual([]);
  });

  it('refuses a breached password before anything is stored', async () => {
    const bed = identityTestbed();

    const result = await new SignUp(bed.deps).execute({
      ...signUpInput,
      password: BREACHED_PASSWORD,
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [{ path: 'password', code: 'breached_password' }],
      },
    });
    expect(bed.store.users.size).toBe(0);
    expect(bed.emailRequests).toEqual([]);
  });

  it('allows five sign-ups a minute from one IP', async () => {
    const bed = identityTestbed();
    const attempts = [];
    for (let index = 0; index < 6; index += 1) {
      attempts.push(
        await new SignUp(bed.deps).execute({
          ...signUpInput,
          email: `u${String(index)}@example.com`,
        }),
      );
    }

    expect(attempts.slice(0, 5).every((result) => result.ok)).toBe(true);
    expect(attempts[5]).toMatchObject({
      ok: false,
      error: { code: 'rate_limited', meta: { retryAfterSeconds: 60 } },
    });
  });
});

describe('IssueAccountEmail (worker)', () => {
  it('sends a verification link whose token is stored only as a hash', async () => {
    const bed = identityTestbed();

    const { userId, token } = await signedUp(bed);

    expect(bed.sentEmails).toEqual([
      {
        kind: 'verify_email',
        to: 'ada@example.com',
        name: 'Ada Lovelace',
        locale: 'en',
        link: `https://admin.test/verify-email#token=${token}`,
        signIn: null,
      },
    ]);
    expect([...bed.store.tokens.values()]).toMatchObject([
      {
        userId,
        kind: 'email_verification',
        tokenHash: `hash(${token})`,
        expiresAt: new Date('2026-11-23T10:00:00.000Z'),
        usedAt: null,
      },
    ]);
  });

  it('tells the owner of a taken email where to sign in, with no token', async () => {
    const bed = identityTestbed();
    const { userId } = await signedUp(bed);

    await expect(
      new IssueAccountEmail(bed.deps).execute({ kind: 'account_exists', userId }),
    ).resolves.toBe('sent');

    expect(bed.sentEmails.at(-1)).toMatchObject({
      kind: 'account_exists',
      link: 'https://admin.test/sign-in',
    });
    expect(bed.store.tokens.size).toBe(1);
  });

  it('skips accounts that no longer need the email', async () => {
    const bed = identityTestbed();
    const { userId, token } = await signedUp(bed);
    await new VerifyEmail(bed.deps).execute({ token, ip: IP });
    const issue = new IssueAccountEmail(bed.deps);
    const unknown = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;

    await expect(issue.execute({ kind: 'verify_email', userId })).resolves.toBe('skipped');
    await expect(issue.execute({ kind: 'password_reset', userId: unknown })).resolves.toBe(
      'skipped',
    );
  });
});

describe('VerifyEmail', () => {
  it('marks the address verified once, and refuses the same link again', async () => {
    const bed = identityTestbed();
    const { userId, token } = await signedUp(bed);
    const verify = new VerifyEmail(bed.deps);

    await expect(verify.execute({ token, ip: IP })).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    expect(bed.store.users.get(userId)?.emailVerifiedAt).toEqual(bed.clock.now());

    await expect(verify.execute({ token, ip: IP })).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'token', code: 'invalid_token' }] },
    });
  });

  it('refuses a link after 24 hours, and a token it never issued', async () => {
    const bed = identityTestbed();
    const { token } = await signedUp(bed);
    const verify = new VerifyEmail(bed.deps);

    bed.clock.advance(24 * 3_600_000);

    await expect(verify.execute({ token, ip: IP })).resolves.toMatchObject({ ok: false });
    await expect(verify.execute({ token: 'forged', ip: IP })).resolves.toMatchObject({
      ok: false,
    });
  });
});

describe('ResendVerification', () => {
  it('sends a new link that replaces the old one', async () => {
    const bed = identityTestbed();
    const { token: first } = await signedUp(bed);

    await new ResendVerification(bed.deps).execute({ email: ' Ada@Example.com ', ip: IP });
    const request = bed.emailRequests.at(-1);
    if (request === undefined) throw new Error('no email requested');
    await new IssueAccountEmail(bed.deps).execute(request);
    const second = bed.sentEmails.at(-1)?.link.split('#token=')[1] ?? '';

    const verify = new VerifyEmail(bed.deps);
    await expect(verify.execute({ token: first, ip: IP })).resolves.toMatchObject({ ok: false });
    await expect(verify.execute({ token: second, ip: IP })).resolves.toMatchObject({ ok: true });
  });

  it('answers the same for an unknown or verified address, and sends nothing', async () => {
    const bed = identityTestbed();
    const { token } = await signedUp(bed);
    await new VerifyEmail(bed.deps).execute({ token, ip: IP });
    const resend = new ResendVerification(bed.deps);
    const before = bed.emailRequests.length;

    const verified = await resend.execute({ email: 'ada@example.com', ip: IP });
    const unknown = await resend.execute({ email: 'nobody@example.com', ip: IP });

    expect(verified).toEqual({ ok: true, value: undefined });
    expect(unknown).toEqual(verified);
    expect(bed.emailRequests).toHaveLength(before);
  });
});
