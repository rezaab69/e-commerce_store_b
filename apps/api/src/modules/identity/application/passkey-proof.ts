// Whose passkey answered a challenge of ours (security §5.1): for signing in, and for confirming who
// one is before something sensitive. An answer counts once, whatever comes of it.
import type { Uuid } from '@sb/core';

import type { IdentityDependencies, PasskeyAnswer, PasskeyPurpose, User } from './ports.ts';

/** The challenge of ours that the answer is to, used up; null when it is to none. */
export async function takeChallenge(
  { ceremonies, clock, store, tokens }: IdentityDependencies,
  answer: PasskeyAnswer,
  purpose: PasskeyPurpose,
  userId: Uuid | null,
): Promise<string | null> {
  const challenge = ceremonies.challengeOf(answer);
  if (challenge === null) return null;
  const taken = await store.transaction(({ passkeys }) =>
    passkeys.takeChallenge({ hash: tokens.hash(challenge), purpose, userId, now: clock.now() }),
  );
  return taken ? challenge : null;
}

/** Whose passkey answered; null when it does not verify. */
export async function provePasskey(
  deps: IdentityDependencies,
  answer: PasskeyAnswer,
): Promise<User | null> {
  const { ceremonies, clock, store } = deps;
  const challenge = await takeChallenge(deps, answer, 'prove', null);
  if (challenge === null) return null;
  const passkey = await store.transaction(({ passkeys }) => passkeys.find(answer.id));
  if (passkey === null) return null;
  const proof = await ceremonies.proven(answer, challenge, passkey);
  if (proof === null) return null;
  return store.transaction(async ({ passkeys, users }) => {
    if (!(await passkeys.use(passkey.id, proof, clock.now()))) return null;
    const user = await users.findById(passkey.userId);
    return user?.status === 'active' ? user : null;
  });
}
