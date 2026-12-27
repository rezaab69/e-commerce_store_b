import type { Uuid } from '@sb/core';
import { expect, it } from 'vitest';

import { createTipsToken } from '../../../runtime/security/tips-token.ts';
import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import { UpdatePreferences } from './preferences.ts';
import { SignUp } from './registration.ts';
import { AuthenticateSession, SignIn } from './sessions.ts';

const KEYS = `test:${'ab'.repeat(32)}`;
const IP = '192.0.2.10';
const ada = { email: 'ada@example.com', password: 'correct horse battery' };

async function signedIn(bed: IdentityTestbed) {
  const started = await new SignIn(bed.deps).execute({ ...ada, ip: IP, userAgent: null });
  if (!started.ok) throw new Error(started.error.message);
  const auth = await new AuthenticateSession(bed.deps).execute(started.value.session.token);
  if (!auth.ok) throw new Error(auth.error.message);
  return auth.value;
}

async function withAccount(): Promise<IdentityTestbed> {
  const bed = identityTestbed();
  await new SignUp(bed.deps).execute({ ...ada, name: 'Ada', locale: 'en', ip: IP });
  return bed;
}

it('keeps the language and the wish for tips, and leaves alone what is not named', async () => {
  const bed = await withAccount();
  const preferences = new UpdatePreferences(bed.deps);
  expect(preferences.read(await signedIn(bed))).toEqual({ locale: 'en', tips: true });

  expect(await preferences.execute(await signedIn(bed), { locale: 'fa' })).toEqual({
    locale: 'fa',
    tips: true,
  });
  await preferences.execute(await signedIn(bed), { tips: false });
  expect(preferences.read(await signedIn(bed))).toEqual({ locale: 'fa', tips: false });
});

it('stops the tips with the link of an email, without a session', async () => {
  const bed = await withAccount();
  const preferences = new UpdatePreferences(bed.deps);
  const { user } = await signedIn(bed);

  expect(await preferences.stopTips(KEYS, 'made-up')).toMatchObject({ ok: false });
  expect(preferences.read(await signedIn(bed)).tips).toBe(true);

  const token = createTipsToken(KEYS, user.id);
  expect(await preferences.stopTips(KEYS, token)).toMatchObject({ ok: true });
  expect(await preferences.stopTips(KEYS, token)).toMatchObject({ ok: true });
  expect(preferences.read(await signedIn(bed)).tips).toBe(false);

  const gone = createTipsToken(KEYS, '0193b6d4-0000-7000-8000-00000000aaaa' as Uuid);
  expect(await preferences.stopTips(KEYS, gone)).toMatchObject({ ok: true });
});
