import { unwrap } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { totpCode, totpStep } from './totp.ts';
import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import type { ExternalProfile, ExternalSignInRequest } from './ports.ts';
import { createIdentityUseCases, type IdentityUseCases } from './use-cases.ts';

const ADA: ExternalProfile = {
  issuer: 'https://id.example.com',
  subject: 'ada-1',
  email: 'Ada@example.com',
  emailVerified: true,
  name: 'Ada Lovelace',
};

let w: IdentityTestbed;
let useCases: IdentityUseCases;
let profile: ExternalProfile | null;
let down: boolean;

beforeEach(() => {
  profile = ADA;
  down = false;
  w = identityTestbed(undefined, {
    name: 'Example',
    authorizationUrl: ({ state }) =>
      down
        ? Promise.reject(new Error('down'))
        : Promise.resolve(`https://id.example.com/authorize?state=${state}`),
    redeem: () => (down ? Promise.reject(new Error('down')) : Promise.resolve(profile)),
  });
  useCases = createIdentityUseCases(w.deps);
});

const browser = { ip: '203.0.113.7', userAgent: 'Firefox', deviceToken: 'known-browser' };

async function visit(change: { state?: string; request?: ExternalSignInRequest | null } = {}) {
  const { request } = unwrap(await useCases.externalSignIn.start());
  return useCases.externalSignIn.complete({
    ...browser,
    code: 'code',
    state: request.state,
    request,
    ...change,
  });
}

describe('sign-in at an external identity provider (IDN-010)', () => {
  it('makes an account with a verified address and its organization', async () => {
    const { user } = unwrap(await visit());

    expect(user).toMatchObject({ email: 'ada@example.com', name: 'Ada Lovelace' });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(w.announcedAccounts).toHaveLength(1);
    expect(unwrap(await visit()).user.id).toBe(user.id);
    expect(w.store.users.size).toBe(1);
    expect(w.store.externalAccounts.size).toBe(1);
  });

  it('makes no account for an address without an invitation, and still knows those that have one', async () => {
    profile = { ...ADA, email: 'uninvited@example.com' };
    expect(await visit()).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'by_invitation' } },
    });
    expect(w.store.users.size).toBe(0);

    profile = ADA;
    const { user } = unwrap(await visit());
    profile = { ...ADA, email: 'uninvited@example.com' };
    expect(unwrap(await visit()).user.id).toBe(user.id);
  });

  it('knows the account by its subject, not by an address that changed hands', async () => {
    const { user } = unwrap(await visit());
    profile = { ...ADA, email: 'other@example.com' };
    expect(unwrap(await visit()).user.id).toBe(user.id);
  });

  it('links the account that has the verified address, and keeps its password', async () => {
    unwrap(
      await useCases.signUp.execute({
        email: 'ada@example.com',
        password: 'correct horse battery',
        name: 'Ada',
        ip: 'x',
      }),
    );
    const [id] = [...w.store.users.keys()];
    await useCases.issueAccountEmail.execute({ kind: 'verify_email', userId: id ?? ('' as never) });
    const token = w.sentEmails.at(-1)?.link.split('token=')[1] ?? '';
    unwrap(await useCases.verifyEmail.execute({ token, ip: 'x' }));

    const { user } = unwrap(await visit());

    expect(user.id).toBe(id);
    expect(user.passwordHash).toBe('fake:correct horse battery');
  });

  it('leaves nothing to whoever took the address before its owner came', async () => {
    const taken = { email: 'ada@example.com', password: 'the squatter knows it' };
    unwrap(await useCases.signUp.execute({ ...taken, name: 'Not Ada', ip: 'x' }));
    const squatter = unwrap(await useCases.signIn.execute({ ...taken, ...browser }));

    unwrap(await visit());

    await expect(useCases.signIn.execute({ ...taken, ...browser })).resolves.toMatchObject({
      error: { code: 'unauthenticated' },
    });
    await expect(useCases.authenticate.execute(squatter.session.token)).resolves.toMatchObject({
      ok: false,
    });
  });

  it('refuses an address the provider has not verified, or does not tell', async () => {
    for (const change of [{ emailVerified: false }, { email: null }]) {
      profile = { ...ADA, ...change };
      await expect(visit()).resolves.toMatchObject({
        error: { code: 'forbidden', meta: { reason: 'email_not_verified' } },
      });
    }
    expect(w.store.users.size).toBe(0);
  });

  it('refuses a visit this browser did not begin', async () => {
    await expect(visit({ request: null })).resolves.toMatchObject({ ok: false });
    await expect(visit({ state: 'another' })).resolves.toMatchObject({ ok: false });
    expect(w.store.users.size).toBe(0);
  });

  it('refuses a code the provider does not vouch for', async () => {
    profile = null;
    await expect(visit()).resolves.toMatchObject({ error: { code: 'validation_error' } });
  });

  it('asks for the second factor as well', async () => {
    const auth = unwrap(await useCases.authenticate.execute(unwrap(await visit()).session.token));
    const { secret } = unwrap(await useCases.enrollSecondFactor.execute(auth));
    const code = totpCode(secret, totpStep(w.clock.now()));
    unwrap(await useCases.confirmSecondFactor.execute(auth, code));

    const again = unwrap(await visit());

    expect(again.awaitsCode).toBe(true);
    await expect(useCases.authenticate.execute(again.session.token)).resolves.toMatchObject({
      ok: false,
    });
  });

  it('says so when the provider is down, and when there is none', async () => {
    down = true;
    await expect(useCases.externalSignIn.start()).resolves.toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    const none = createIdentityUseCases(identityTestbed().deps);
    expect(none.externalSignIn.providerName).toBeNull();
    await expect(none.externalSignIn.start()).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('unlinks an account elsewhere, of one’s own alone', async () => {
    const auth = unwrap(await useCases.authenticate.execute(unwrap(await visit()).session.token));
    const [account] = (await useCases.getAccountSecurity.execute(auth)).externalAccounts;
    const id = account?.id ?? ('' as never);

    profile = { ...ADA, subject: 'bob-1', email: 'bob@example.com' };
    const bob = unwrap(await useCases.authenticate.execute(unwrap(await visit()).session.token));
    await expect(useCases.removeExternalAccount.execute(bob, id)).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
    unwrap(await useCases.removeExternalAccount.execute(auth, id));
    expect((await useCases.getAccountSecurity.execute(auth)).externalAccounts).toEqual([]);
  });
});
