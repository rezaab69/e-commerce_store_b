import { describe, expect, it } from 'vitest';

import { identityTestbed, type IdentityTestbed } from '../test-support/testbed.ts';
import { IssueAccountEmail } from './account-emails.ts';
import { RequestPasswordReset } from './password-reset.ts';
import { SignUp } from './registration.ts';
import { DeleteSpentCredentials } from './retention.ts';
import { SignIn, SignOut } from './sessions.ts';

const DAY = 24 * 60 * 60 * 1_000;
const PASSWORD = 'correct horse battery';

async function signIn(bed: IdentityTestbed): Promise<string> {
  const result = await new SignIn(bed.deps).execute({
    email: 'ada@example.com',
    password: PASSWORD,
    ip: '192.0.2.10',
    userAgent: null,
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.session.token;
}

describe('DeleteSpentCredentials (security §9)', () => {
  it('deletes sessions 30 days after they ended and tokens a day after they were spent', async () => {
    const bed = identityTestbed();
    await new SignUp(bed.deps).execute({
      email: 'ada@example.com',
      password: PASSWORD,
      name: 'Ada',
      ip: '192.0.2.10',
    });
    const signedOut = await signIn(bed);
    await new SignOut(bed.deps).execute(signedOut);
    const kept = await signIn(bed);
    await new RequestPasswordReset(bed.deps).execute({
      email: 'ada@example.com',
      ip: '192.0.2.10',
    });
    // The worker issues the links: the verification of sign-up, then the reset.
    for (const request of bed.emailRequests) await new IssueAccountEmail(bed.deps).execute(request);
    const cleanup = new DeleteSpentCredentials(bed.deps);

    const now = await cleanup.execute();
    bed.clock.advance(3 * DAY);
    const daysLater = await cleanup.execute();
    bed.clock.advance(28 * DAY);
    const monthLater = await cleanup.execute();

    expect(now).toEqual({ sessions: 0, tokens: 0, signIns: 0, devices: 0, passkeyChallenges: 0 });
    // The verification link of sign-up (24 h) and the reset link (60 min) are spent.
    expect(daysLater).toEqual({
      sessions: 0,
      tokens: 2,
      signIns: 0,
      devices: 0,
      passkeyChallenges: 0,
    });
    // Signed out on day 0: deleted. Idle since day 7: kept until day 37.
    expect(monthLater).toEqual({
      sessions: 1,
      tokens: 0,
      signIns: 0,
      devices: 0,
      passkeyChallenges: 0,
    });
    expect([...bed.store.sessions.values()]).toEqual([
      expect.objectContaining({ tokenHash: `hash(${kept})` }),
    ]);

    // Sign-ins are kept for 90 days, and the browsers they came from for 180.
    bed.clock.advance(60 * DAY);
    await expect(cleanup.execute()).resolves.toMatchObject({ signIns: 2, devices: 0 });
    bed.clock.advance(90 * DAY);
    await expect(cleanup.execute()).resolves.toMatchObject({ signIns: 0, devices: 2 });
  });
});
