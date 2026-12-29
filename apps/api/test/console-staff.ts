// People of the platform for integration tests: an account with an authenticator app, a role, and a
// session of the console (P7-WP4).
import { CONSOLE_COOKIE, type PlatformRole } from '@sb/contracts';
import { decodeTypeId, systemClock } from '@sb/core';
import type { Pool } from 'pg';
import { expect } from 'vitest';

import { totpCode, totpStep } from '../src/modules/identity/application/totp.ts';
import type { Harness, Person } from './api-harness.ts';

type Reply = Awaited<ReturnType<Harness['call']>>;

export interface StaffMember extends Person {
  readonly secret: string;
  readonly userUuid: string;
  /** The session of the console. */
  readonly console: string;
}

export const cookieIn = (reply: Reply, name: string): string => {
  const cookie = reply.headers
    .getSetCookie()
    .map((header) => header.split(';')[0] ?? '')
    .find((pair) => pair.startsWith(`${name}=`));
  if (cookie === undefined) throw new Error(`no ${name}: ${reply.text}`);
  return cookie;
};

/** An account with an authenticator app. */
export async function protectedAccount(
  harness: Harness,
  label: string,
): Promise<Person & { readonly secret: string }> {
  const person = await harness.merchantWithStore(label);
  const enrolled = await harness.call('POST', '/auth/v1/mfa/enroll', {
    cookie: person.cookie,
    body: {},
  });
  const secret = String(enrolled.body.secret);
  // Signing in uses the next step's code, as this one is used here. Both are still accepted when a
  // step ends before the request arrives; the code of the step before this one would not be.
  const code = totpCode(secret, totpStep(systemClock.now()));
  const confirmed = await harness.call('POST', '/auth/v1/mfa/verify', {
    cookie: person.cookie,
    body: { code },
  });
  expect(confirmed.status, confirmed.text).toBe(200);
  return { ...person, secret };
}

export const signInToConsole = (
  harness: Harness,
  person: Pick<Person, 'email' | 'password'>,
): Promise<Reply> =>
  harness.call('POST', '/platform/v1/session', {
    body: { email: person.email, password: person.password },
  });

export async function staffMember(
  harness: Harness,
  system: Pool,
  role: PlatformRole,
): Promise<StaffMember> {
  const account = await protectedAccount(harness, `console-${role.replace('_', '-')}`);
  const user = decodeTypeId('usr', account.userId);
  if (!user.ok) throw new Error(`not an id: ${account.userId}`);
  await system.query(
    `insert into platform.platform_staff (user_id, role, is_active, created_at, updated_at)
     values ($1, $2, true, now(), now())`,
    [user.value, role],
  );
  const pending = cookieIn(await signInToConsole(harness, account), CONSOLE_COOKIE);
  const complete = await harness.call('POST', '/platform/v1/session/code', {
    cookie: pending,
    body: { code: totpCode(account.secret, totpStep(systemClock.now()) + 1) },
  });
  expect(complete.status, complete.text).toBe(200);
  return { ...account, userUuid: user.value, console: cookieIn(complete, CONSOLE_COOKIE) };
}
