// Visits of platform staff to a store's admin (PLT-002) and how staff are recognised for the
// console (P7.4.1), without a database.
import { type Uuid, unwrap } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import { StaffIdentity } from './staff-identity.ts';
import { SupportVisits } from './support-visits.ts';
import { totpCode, totpStep } from './totp.ts';
import { createIdentityUseCases, type IdentityUseCases } from './use-cases.ts';

const EMAIL = 'ada@example.com';
const PASSWORD = 'correct horse battery';
const MINUTE = 60_000;
const STORE = '01938c1a-7b00-7000-8000-000000000001' as Uuid;
const SOMEBODY = '01938c1a-7b00-7000-8000-000000000002' as Uuid;

const request = { ip: '203.0.113.7', userAgent: 'Firefox', deviceToken: undefined };

let w: IdentityTestbed;
let useCases: IdentityUseCases;
let visits: SupportVisits;
let staffUserId: Uuid;

beforeEach(async () => {
  w = identityTestbed();
  useCases = createIdentityUseCases(w.deps);
  visits = new SupportVisits(w.deps);
  unwrap(await useCases.signUp.execute({ email: EMAIL, password: PASSWORD, name: 'Ada', ip: 'x' }));
  staffUserId = [...w.store.users.keys()][0]!;
});

const begin = (minutes = 30) =>
  visits.begin({ staffUserId, storeId: STORE, reason: 'A question', minutes, elevated: false });

const enter = (code: string, presentedToken?: string) =>
  visits.enter({ ...request, code, presentedToken });

const REFUSED = { ok: false, error: { code: 'unauthenticated' } };

describe('a visit to a store (PLT-002)', () => {
  it('opens once, for its store alone, and says so in the store’s audit log', async () => {
    const { code, visit } = await begin();
    const { token } = unwrap(await enter(code));

    await expect(useCases.authenticate.execute(token)).resolves.toMatchObject(REFUSED);
    const { session } = unwrap(await useCases.authenticate.execute(token, { visits: true }));
    expect(session.support).toEqual({ visitId: visit.id, storeId: STORE, elevated: false });
    expect(w.merchantEntries).toMatchObject([
      {
        action: 'support_access.started',
        storeId: STORE,
        summary: { purpose: 'A question', elevated: false },
      },
    ]);

    await expect(enter(code)).resolves.toMatchObject(REFUSED);
    await expect(enter('another code')).resolves.toMatchObject(REFUSED);
  });

  it('takes a minute at most to open, and an hour at most to last', async () => {
    const { code } = await begin();
    w.clock.advance(MINUTE);
    await expect(enter(code)).resolves.toMatchObject(REFUSED);
    await expect(begin(61)).rejects.toThrow('an hour at most');

    const { token } = unwrap(await enter((await begin(5)).code));
    w.clock.advance(5 * MINUTE);
    await expect(useCases.authenticate.execute(token, { visits: true })).resolves.toMatchObject(
      REFUSED,
    );
  });

  it('ends the session the browser had there', async () => {
    const own = unwrap(
      await useCases.signIn.execute({ email: EMAIL, password: PASSWORD, ...request }),
    ).session.token;
    unwrap(await enter((await begin()).code, own));
    await expect(useCases.authenticate.execute(own)).resolves.toMatchObject(REFUSED);
  });

  it('is ended by whoever began it or by an admin, and once', async () => {
    const { code, visit } = await begin();
    const { token } = unwrap(await enter(code));
    await expect(visits.end(visit.id, SOMEBODY)).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
    unwrap(await visits.end(visit.id, null));
    unwrap(await visits.end(visit.id, staffUserId));
    await expect(useCases.authenticate.execute(token, { visits: true })).resolves.toMatchObject(
      REFUSED,
    );
    expect(w.merchantEntries.map(({ action }) => action)).toEqual([
      'support_access.started',
      'support_access.ended',
    ]);
  });

  it('ends by signing out of it', async () => {
    const { token } = unwrap(await enter((await begin()).code));
    await useCases.signOut.execute(token);
    expect(w.merchantEntries.at(-1)?.action).toBe('support_access.ended');
  });

  it('tells the merchant nothing of a visit that never took place', async () => {
    const { code, visit } = await begin();
    unwrap(await visits.end(visit.id, staffUserId));
    expect(w.merchantEntries).toEqual([]);
    await expect(enter(code)).resolves.toMatchObject(REFUSED);
  });
});

describe('who signs in to the console (P7.4.1)', () => {
  const check = (password: string) =>
    new StaffIdentity(w.deps).checkPassword({ email: EMAIL, password, ip: 'x', userAgent: null });

  async function withAnApp(): Promise<string> {
    const signedIn = await useCases.signIn.execute({
      email: EMAIL,
      password: PASSWORD,
      ...request,
    });
    const auth = unwrap(await useCases.authenticate.execute(unwrap(signedIn).session.token));
    const { secret } = unwrap(await useCases.enrollSecondFactor.execute(auth));
    const code = totpCode(secret, totpStep(w.clock.now()));
    unwrap(await useCases.confirmSecondFactor.execute(auth, code));
    w.clock.advance(MINUTE);
    return secret;
  }

  it('answers an account without a second factor like a wrong password', async () => {
    const wrong = await check('not the password');
    expect(wrong).toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
    await expect(check(PASSWORD)).resolves.toEqual(wrong);
    await expect(new StaffIdentity(w.deps).find(staffUserId)).resolves.toBeNull();
  });

  it('takes a code once', async () => {
    const secret = await withAnApp();
    const identity = new StaffIdentity(w.deps);
    expect(unwrap(await check(PASSWORD)).id).toBe(staffUserId);
    await expect(identity.find(staffUserId)).resolves.toMatchObject({ email: EMAIL });
    const code = totpCode(secret, totpStep(w.clock.now()));
    unwrap(await identity.checkCode(staffUserId, code));
    await expect(identity.checkCode(staffUserId, code)).resolves.toMatchObject({ ok: false });
  });

  it('has no single sign-on until a provider is set', async () => {
    const identity = new StaffIdentity(w.deps);
    expect(identity.providerName).toBeNull();
    await expect(identity.startExternal()).resolves.toMatchObject({ ok: false });
    await expect(
      identity.completeExternal({ code: 'c', state: 's', request: null, ip: 'x' }),
    ).resolves.toMatchObject({ ok: false });
  });
});
