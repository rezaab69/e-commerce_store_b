// What the tenancy module may know of accounts, and the account of an invited person (IDN-004).
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { BREACHED_PASSWORD, identityTestbed } from '../test-support/testbed.ts';
import { ACCOUNT_EXISTS, FindAccounts, RegisterInvitedAccount } from './accounts.ts';
import { SignUp } from './registration.ts';

const invited = { email: ' Bob@Example.com ', name: ' Bob ', password: 'correct horse battery' };

describe('RegisterInvitedAccount (IDN-004)', () => {
  it('creates an active account whose email is verified already', async () => {
    const bed = identityTestbed();

    const result = await new RegisterInvitedAccount(bed.deps).execute({
      ...invited,
      locale: 'en-GB',
    });

    expect(result.ok).toBe(true);
    const [user] = bed.store.users.values();
    expect(user).toMatchObject({
      email: 'Bob@Example.com',
      name: 'Bob',
      locale: 'en',
      status: 'active',
      emailVerifiedAt: new Date('2026-11-22T10:00:00.000Z'),
      passwordHash: 'fake:correct horse battery',
    });
    expect(result.ok && result.value.userId).toBe(user?.id);
    // Neither a verification email nor an organization of its own: the invitation brings both.
    expect(bed.emailRequests).toEqual([]);
    expect(bed.announcedAccounts).toEqual([]);
  });

  it('refuses a weak or breached password, under the account field', async () => {
    const bed = identityTestbed();
    const register = new RegisterInvitedAccount(bed.deps);

    const short = await register.execute({ ...invited, password: 'short' });
    const breached = await register.execute({ ...invited, password: BREACHED_PASSWORD });

    expect(short.ok || short.error.issues.map(({ path }) => path)).toEqual(['account.password']);
    expect(breached.ok || breached.error.issues.map(({ code }) => code)).toEqual([
      'breached_password',
    ]);
    expect(bed.store.users.size).toBe(0);
  });

  it('answers an address that has an account with a conflict, and changes nothing', async () => {
    const bed = identityTestbed();
    await new SignUp(bed.deps).execute({ ...invited, ip: '192.0.2.10' });

    const result = await new RegisterInvitedAccount(bed.deps).execute({
      ...invited,
      email: 'bob@example.com',
    });

    expect(result).toEqual({ ok: false, error: ACCOUNT_EXISTS });
    expect([...bed.store.users.values()].map((user) => user.emailVerifiedAt)).toEqual([null]);
  });
});

describe('FindAccounts', () => {
  it('finds profiles by identifier and by email, never the password hash', async () => {
    const bed = identityTestbed();
    const registered = await new RegisterInvitedAccount(bed.deps).execute(invited);
    if (!registered.ok) throw new Error('not registered');
    const { userId } = registered.value;
    const find = new FindAccounts(bed.deps);

    const byIds = await find.byIds([userId, '0190f8a4-3b2c-7d6e-8f00-000000000000' as Uuid]);
    const byEmail = await find.byEmail('BOB@example.com');

    const profile = {
      id: userId,
      email: 'Bob@Example.com',
      name: 'Bob',
      locale: 'en',
      active: true,
      emailVerified: true,
    };
    expect([...byIds.values()]).toEqual([profile]);
    expect(byEmail).toEqual(profile);
    expect(await find.byEmail('nobody@example.com')).toBeNull();
    expect((await find.byIds([])).size).toBe(0);
  });
});
