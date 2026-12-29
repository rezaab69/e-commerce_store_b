import { type Uuid, unwrap } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { SoftwarePasskey } from '../../../../test/software-passkey.ts';
import { ADMIN_URL, identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import type { Authenticated } from './sessions.ts';
import { createIdentityUseCases, type IdentityUseCases } from './use-cases.ts';

const PASSWORD = 'correct horse battery';
const MINUTE = 60_000;
const request = {
  ip: '203.0.113.7',
  userAgent: 'Firefox',
  deviceToken: 'known-browser',
  presentedToken: undefined,
};

let w: IdentityTestbed;
let useCases: IdentityUseCases;

const signUp = async (email: string): Promise<Authenticated> => {
  unwrap(await useCases.signUp.execute({ email, password: PASSWORD, name: 'Ada', ip: email }));
  const { session } = unwrap(
    await useCases.signIn.execute({ email, password: PASSWORD, ...request }),
  );
  return unwrap(await useCases.authenticate.execute(session.token));
};

beforeEach(() => {
  w = identityTestbed();
  useCases = createIdentityUseCases(w.deps);
});

async function add(auth: Authenticated, key = new SoftwarePasskey(ADMIN_URL)) {
  const options = unwrap(await useCases.beginPasskey.execute(auth));
  const stored = unwrap(
    await useCases.addPasskey.execute(auth, { name: 'Laptop', passkey: key.create(options) }),
  );
  return { key, stored };
}

const challenge = async () => unwrap(await useCases.passkeySignIn.begin(request.ip));

const signIn = async (key: SoftwarePasskey, options?: { readonly challenge: string }) =>
  useCases.passkeySignIn.complete({
    ...request,
    passkey: key.get(options ?? (await challenge())),
  });

describe('passkeys (IDN-011)', () => {
  it('signs in with one, for the password and the second factor at once', async () => {
    const auth = await signUp('ada@example.com');
    const { key } = await add(auth);

    const signedIn = unwrap(await signIn(key));

    expect(signedIn.user.id).toBe(auth.user.id);
    expect(signedIn.awaitsCode).toBe(false);
    expect(w.store.signIns.at(-1)).toMatchObject({ method: 'passkey', outcome: 'succeeded' });
    expect(w.store.audited.map(({ action }) => action)).toContain('user.passkey_added');
    expect(w.emailRequests.map(({ kind }) => kind)).toContain('passkey_added');
  });

  it('takes an answer once, and only to a challenge of ours that is not old', async () => {
    const { key } = await add(await signUp('ada@example.com'));
    const options = await challenge();
    expect((await signIn(key, options)).ok).toBe(true);
    expect((await signIn(key, options)).ok).toBe(false);
    expect((await signIn(key, { challenge: 'bWFkZS11cA' })).ok).toBe(false);

    const old = await challenge();
    w.clock.advance(6 * MINUTE);
    expect((await signIn(key, old)).ok).toBe(false);
  });

  it('refuses a challenge that was made for adding a passkey', async () => {
    const auth = await signUp('ada@example.com');
    const { key } = await add(auth);
    const options = unwrap(await useCases.beginPasskey.execute(auth));
    expect((await signIn(key, options)).ok).toBe(false);
  });

  it.each([
    ['of a page elsewhere', { origin: 'https://admin.example.com.evil.example' }],
    ['that did not ask for its user', { verifiesUser: false }],
  ])('refuses a passkey %s', async (_case, options) => {
    const auth = await signUp('ada@example.com');
    const begun = unwrap(await useCases.beginPasskey.execute(auth));
    const refused = await useCases.addPasskey.execute(auth, {
      name: 'Laptop',
      passkey: new SoftwarePasskey(ADMIN_URL, options).create(begun),
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'validation_error' } });
    expect(w.store.passkeys.size).toBe(0);
  });

  it('refuses a signature of another key, a copy that counts from behind, and a stranger', async () => {
    const auth = await signUp('ada@example.com');
    const { key } = await add(auth);
    const forged = new SoftwarePasskey(ADMIN_URL).get(await challenge());
    const asKey = { ...request, passkey: { ...forged, id: key.id, rawId: key.id } };
    expect((await useCases.passkeySignIn.complete(asKey)).ok).toBe(false);
    expect((await signIn(new SoftwarePasskey(ADMIN_URL))).ok).toBe(false);

    expect((await signIn(key)).ok).toBe(true);
    key.counter = 1;
    expect((await signIn(key)).ok).toBe(false);
  });

  it('is no way into a disabled account', async () => {
    const auth = await signUp('ada@example.com');
    const { key } = await add(auth);
    const row = w.store.users.get(auth.user.id)!;
    w.store.users.set(row.id, { ...row, status: 'disabled' });
    expect((await signIn(key)).ok).toBe(false);
  });

  it('confirms who one is, but not with the passkey of somebody else', async () => {
    const ada = await signUp('ada@example.com');
    const eve = await signUp('eve@example.com');
    const [adas, eves] = [await add(ada), await add(eve)];
    w.clock.advance(20 * MINUTE);
    expect(await useCases.beginPasskey.execute(ada)).toMatchObject({
      error: { code: 'reauthentication_required' },
    });

    const wrong = { passkey: eves.key.get(await challenge()) };
    expect((await useCases.reauthenticate.execute(ada, wrong)).ok).toBe(false);
    const right = { passkey: adas.key.get(await challenge()) };
    expect((await useCases.reauthenticate.execute(ada, right)).ok).toBe(true);
  });

  it('is removed by its owner alone, who is told', async () => {
    const ada = await signUp('ada@example.com');
    const eve = await signUp('eve@example.com');
    const { key, stored } = await add(ada);
    const id: Uuid = stored.id;
    expect(await useCases.removePasskey.execute(eve, id)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect((await useCases.removePasskey.execute(ada, id)).ok).toBe(true);
    expect((await signIn(key)).ok).toBe(false);
    expect(w.emailRequests.at(-1)).toMatchObject({ kind: 'passkey_removed' });
  });

  it('has a limit per account', async () => {
    const auth = await signUp('ada@example.com');
    for (let index = 0; index < 20; index += 1) await add(auth);
    expect(await useCases.beginPasskey.execute(auth)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'passkey_limit' } },
    });
  });
});
