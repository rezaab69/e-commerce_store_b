// Passkeys (IDN-011; P8.7.2; security §5.1). One signs a person in on its own, since it is a device
// they have, opened with something they know or are: so it counts for the password and the second
// factor. Each ceremony answers a challenge of ours, once and within five minutes. The rules for
// accounts that sign in with a password are not changed by it: a passkey is added to them.
import { PASSKEYS_MAX } from '@sb/contracts';
import {
  type AppError,
  appError,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { admitAttempt } from './outcomes.ts';
import { provePasskey, takeChallenge } from './passkey-proof.ts';
import type {
  IdentityDependencies,
  PasskeyAnswer,
  PasskeyOptions,
  PasskeyPurpose,
  StoredPasskey,
} from './ports.ts';
import { recentProof } from './second-factor.ts';
import { type SignedIn, type SignInRequest, startSession } from './session-start.ts';
import type { Authenticated } from './sessions.ts';

const CHALLENGE_MS = 5 * 60_000;

/** The same for a passkey nobody has here, one that does not verify and a disabled account. */
export const PASSKEY_REFUSED = appError(
  'unauthenticated',
  'This passkey does not open an account.',
);

const NOT_VERIFIED = validationError([
  {
    path: 'passkey',
    code: 'not_verified',
    message: 'This passkey could not be checked. Try again.',
  },
]);

const TOO_MANY = appError('conflict', `An account can have ${String(PASSKEYS_MAX)} passkeys.`, {
  meta: { reason: 'passkey_limit' },
});

async function keep(
  { clock, store, tokens }: IdentityDependencies,
  challenge: string,
  purpose: PasskeyPurpose,
  userId: Uuid | null,
): Promise<void> {
  const expiresAt = new Date(clock.now().getTime() + CHALLENGE_MS);
  await store.transaction(({ passkeys }) =>
    passkeys.keepChallenge({ hash: tokens.hash(challenge), purpose, userId, expiresAt }),
  );
}

export class PasskeySignIn {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** For signing in, and for confirming who one is. */
  async begin(ip: string): Promise<Result<PasskeyOptions['options'], AppError>> {
    const { ceremonies, limiter } = this.#deps;
    // Counted apart from the answers: every sign-in is one of each.
    const admitted = await admitAttempt(limiter, [
      { action: 'passkey_challenge', scope: 'ip', value: ip },
    ]);
    if (!admitted.ok) return admitted;
    const { challenge, options } = await ceremonies.proof();
    await keep(this.#deps, challenge, 'prove', null);
    return ok(options);
  }

  async complete(
    input: SignInRequest & { readonly passkey: PasskeyAnswer },
  ): Promise<Result<SignedIn, AppError>> {
    const { clock, limiter, store } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'passkey', scope: 'ip', value: input.ip },
    ]);
    if (!admitted.ok) return admitted;
    const user = await provePasskey(this.#deps, input.passkey);
    if (user === null) {
      await store.transaction(({ audit }) =>
        audit.record({
          action: 'user.sign_in_failed',
          actorId: null,
          resourceType: 'user',
          resourceId: null,
          summary: { reason: 'passkey_refused' },
          occurredAt: clock.now(),
        }),
      );
      return err(PASSKEY_REFUSED);
    }
    const proof = { method: 'passkey', secondFactor: true } as const;
    return ok(await startSession(this.#deps, user, input, proof));
  }
}

export class BeginPasskey {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated): Promise<Result<PasskeyOptions['options'], AppError>> {
    const { ceremonies, clock, store } = this.#deps;
    const recent = recentProof(auth, clock.now());
    if (!recent.ok) return recent;
    const existing = await store.transaction(({ passkeys }) => passkeys.listFor(auth.user.id));
    if (existing.length >= PASSKEYS_MAX) return err(TOO_MANY);
    const { challenge, options } = await ceremonies.creation(auth.user, existing);
    await keep(this.#deps, challenge, 'create', auth.user.id);
    return ok(options);
  }
}

export class AddPasskey {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** The challenge says that the person proved who they are when they began. */
  async execute(
    { user }: Authenticated,
    input: { readonly name: string; readonly passkey: PasskeyAnswer },
  ): Promise<Result<StoredPasskey, AppError>> {
    const { ceremonies, clock, emailRequests, ids, store } = this.#deps;
    const challenge = await takeChallenge(this.#deps, input.passkey, 'create', user.id);
    if (challenge === null) return err(NOT_VERIFIED);
    const created = await ceremonies.created(input.passkey, challenge);
    if (created === null) return err(NOT_VERIFIED);
    const now = clock.now();
    const passkey: StoredPasskey = {
      ...created,
      id: ids.next(),
      userId: user.id,
      name: input.name,
      createdAt: now,
      lastUsedAt: null,
    };
    const added = await store.transaction(async ({ audit, passkeys }) => {
      if (!(await passkeys.add(passkey))) return false;
      await audit.record({
        action: 'user.passkey_added',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        summary: { name: input.name },
        occurredAt: now,
      });
      return true;
    });
    if (!added) return err(NOT_VERIFIED);
    await emailRequests.request('passkey_added', user.id);
    return ok(passkey);
  }
}

export class RemovePasskey {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated, id: Uuid): Promise<Result<void, AppError>> {
    const { clock, emailRequests, store } = this.#deps;
    const { user } = auth;
    const now = clock.now();
    const recent = recentProof(auth, now);
    if (!recent.ok) return recent;
    const removed = await store.transaction(async ({ audit, passkeys }) => {
      if (!(await passkeys.remove(user.id, id))) return false;
      await audit.record({
        action: 'user.passkey_removed',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        occurredAt: now,
      });
      return true;
    });
    if (!removed) return err(notFoundError('Passkey'));
    await emailRequests.request('passkey_removed', user.id);
    return ok(undefined);
  }
}
