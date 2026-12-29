// The second factor (IDN-009; security §5.1): setting up an authenticator app, giving its code at
// sign-in, recovery codes for whoever lost the app, and proving again who one is before a sensitive
// action. Secrets are sealed and opened outside database transactions; a code counts once, because
// using it is a conditional update.
import { type AppError, appError, ok, type Result, type Uuid, validationError } from '@sb/core';

import { isAppCode, isRecentlyAuthenticated } from '../domain/second-factor.ts';
import { isSessionActive } from '../domain/sessions.ts';
import {
  admitAttempt,
  admitCode,
  INCORRECT_CODE,
  INCORRECT_PASSWORD,
  NOT_SIGNED_IN,
  reauthenticationRequired,
} from './outcomes.ts';
import { provePasskey } from './passkey-proof.ts';
import type { IdentityDependencies, PasskeyAnswer, SecondFactor } from './ports.ts';
import { newRecoveryCodes, recoveryCodeHash } from './recovery-codes.ts';
import type { Authenticated } from './sessions.ts';
import { type SignedIn, type SignInRequest, startSession } from './session-start.ts';
import { matchTotp, newTotpSecret, totpUri } from './totp.ts';
import { authenticatorSecretContext } from '../../../runtime/security/sealed-contexts.ts';

const ALREADY_SET_UP = appError('conflict', 'An authenticator app is set up already.');
const PASSKEY_NOT_YOURS = validationError([
  { path: 'passkey', code: 'incorrect', message: 'This passkey is not one of your account.' },
]);
const NOT_SET_UP = appError('conflict', 'No authenticator app is set up.');

/** Set up to the end, with a first code. */
const isSetUp = (factor: SecondFactor | null): factor is SecondFactor =>
  factor !== null && factor.confirmedAt !== null;

/** Names the row a secret belongs to: copied to another account it does not open. */
function openSecret({ vault }: IdentityDependencies, factor: SecondFactor): Promise<string> {
  return vault.open(factor.sealed, authenticatorSecretContext(factor.userId));
}

/** Uses up a code of the app or a recovery code; null when it is neither. */
export async function useCode(
  deps: IdentityDependencies,
  userId: Uuid,
  code: string,
): Promise<'app_code' | 'recovery_code' | null> {
  const factor = await deps.store.transaction(({ secondFactors }) => secondFactors.find(userId));
  if (!isSetUp(factor)) return null;
  const secret = await openSecret(deps, factor);
  const now = deps.clock.now();
  if (isAppCode(code)) {
    const step = matchTotp(secret, code, { lastStep: factor.lastStep, now });
    if (step === null) return null;
    const used = await deps.store.transaction(({ secondFactors }) =>
      secondFactors.useStep(userId, step),
    );
    return used ? 'app_code' : null;
  }
  const used = await deps.store.transaction(({ secondFactors }) =>
    secondFactors.useRecoveryCode(userId, recoveryCodeHash(secret, code), now),
  );
  return used ? 'recovery_code' : null;
}

/** `reauthentication_required` unless the person proved who they are a short while ago. */
export function recentProof(auth: Authenticated, now: Date): Result<void, AppError> {
  const at = auth.session.authenticatedAt ?? auth.session.createdAt;
  if (isRecentlyAuthenticated(at, now)) return ok(undefined);
  return { ok: false, error: reauthenticationRequired(auth.user) };
}

export class CompleteSignIn {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** The second step of a sign-in: the pending session of the cookie, and its code. */
  async execute(
    input: SignInRequest & { readonly code: string },
  ): Promise<Result<SignedIn, AppError>> {
    const { store, tokens, clock, limiter, ids, emailRequests } = this.#deps;
    if (input.presentedToken === undefined) return { ok: false, error: NOT_SIGNED_IN };
    const tokenHash = tokens.hash(input.presentedToken);
    const user = await store.transaction(async ({ sessions, users }) => {
      const session = await sessions.findByTokenHash(tokenHash);
      if (session === null || !isSessionActive(session, clock.now())) return null;
      if (session.pendingUntil === null) return null;
      const found = await users.findById(session.userId);
      return found?.status === 'active' ? found : null;
    });
    if (user === null) return { ok: false, error: NOT_SIGNED_IN };
    const admitted = await admitCode(limiter, user.id);
    if (!admitted.ok) return admitted;
    const method = await useCode(this.#deps, user.id, input.code);
    if (method === null) {
      await store.transaction(async ({ audit, signIns }) => {
        const occurredAt = clock.now();
        await signIns.record({
          id: ids.next(),
          userId: user.id,
          outcome: 'wrong_code',
          method: isAppCode(input.code) ? 'app_code' : 'recovery_code',
          ip: input.ip,
          userAgent: input.userAgent,
          occurredAt,
        });
        await audit.record({
          action: 'user.sign_in_failed',
          actorId: null,
          resourceType: 'user',
          resourceId: user.id,
          summary: { reason: 'wrong_code' },
          occurredAt,
        });
      });
      return { ok: false, error: INCORRECT_CODE };
    }
    const signedIn = await startSession(this.#deps, user, input, { method, secondFactor: true });
    if (method === 'recovery_code') await emailRequests.request('recovery_code_used', user.id);
    return ok(signedIn);
  }
}

export class Reauthenticate {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(
    auth: Authenticated,
    input: {
      readonly password?: string | undefined;
      readonly code?: string | undefined;
      readonly passkey?: PasskeyAnswer | undefined;
    },
  ): Promise<Result<void, AppError>> {
    const { store, clock, limiter, hasher, emailRequests } = this.#deps;
    const { user, session } = auth;
    // A passkey is both factors at once, so it does for either kind of account.
    if (input.passkey !== undefined) return this.#withPasskey(auth, input.passkey);
    if (user.hasSecondFactor) {
      const admitted = await admitCode(limiter, user.id);
      if (!admitted.ok) return admitted;
      // The password is not enough where there is a second factor: a thief may have it.
      const method =
        input.code === undefined ? null : await useCode(this.#deps, user.id, input.code);
      if (method === null) return { ok: false, error: INCORRECT_CODE };
      if (method === 'recovery_code') await emailRequests.request('recovery_code_used', user.id);
    } else {
      const admitted = await admitAttempt(limiter, [
        { action: 'reauthenticate', scope: 'account', value: user.id },
      ]);
      if (!admitted.ok) return admitted;
      const matches =
        input.password !== undefined && (await hasher.verify(user.passwordHash, input.password));
      if (!matches) return { ok: false, error: INCORRECT_PASSWORD };
    }
    await store.transaction(({ sessions }) =>
      sessions.confirm(session.id, clock.now(), user.hasSecondFactor),
    );
    return ok(undefined);
  }

  async #withPasskey(
    { session, user }: Authenticated,
    answer: PasskeyAnswer,
  ): Promise<Result<void, AppError>> {
    const { clock, limiter, store } = this.#deps;
    const admitted = await admitCode(limiter, user.id);
    if (!admitted.ok) return admitted;
    const proven = await provePasskey(this.#deps, answer);
    if (proven?.id !== user.id) return { ok: false, error: PASSKEY_NOT_YOURS };
    await store.transaction(({ sessions }) => sessions.confirm(session.id, clock.now(), true));
    return ok(undefined);
  }
}

export class EnrollSecondFactor {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(
    auth: Authenticated,
  ): Promise<Result<{ readonly secret: string; readonly uri: string }, AppError>> {
    const { vault, store, clock, productName } = this.#deps;
    const { user } = auth;
    const recent = recentProof(auth, clock.now());
    if (!recent.ok) return recent;
    const secret = newTotpSecret();
    const sealed = await vault.seal(secret, authenticatorSecretContext(user.id));
    const enrolled = await store.transaction(({ secondFactors }) =>
      secondFactors.enroll({ userId: user.id, sealed, createdAt: clock.now() }),
    );
    if (!enrolled) return { ok: false, error: ALREADY_SET_UP };
    return ok({ secret, uri: totpUri(secret, user.email, productName) });
  }
}

export class ConfirmSecondFactor {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** The recovery codes, which nobody can read again. */
  async execute(auth: Authenticated, code: string): Promise<Result<readonly string[], AppError>> {
    const { store, clock, limiter, ids, emailRequests } = this.#deps;
    const { user, session } = auth;
    const admitted = await admitCode(limiter, user.id);
    if (!admitted.ok) return admitted;
    const factor = await store.transaction(({ secondFactors }) => secondFactors.find(user.id));
    if (factor === null) return { ok: false, error: NOT_SET_UP };
    if (factor.confirmedAt !== null) return { ok: false, error: ALREADY_SET_UP };
    const secret = await openSecret(this.#deps, factor);
    const now = clock.now();
    const step = matchTotp(secret, code, { lastStep: null, now });
    if (step === null) return { ok: false, error: INCORRECT_CODE };
    const codes = newRecoveryCodes();
    const confirmed = await store.transaction(async (repositories) => {
      const { secondFactors, sessions, audit } = repositories;
      if (!(await secondFactors.confirm(user.id, factor.createdAt, step, now))) return false;
      await secondFactors.replaceRecoveryCodes(
        user.id,
        codes.map((each) => ({ id: ids.next(), hash: recoveryCodeHash(secret, each) })),
        now,
      );
      // Sessions opened with the password alone end; this one has just given a code.
      await sessions.revokeAll(user.id, now, session.id);
      await sessions.confirm(session.id, now, true);
      await audit.record({
        action: 'user.mfa_enabled',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        occurredAt: now,
      });
      return true;
    });
    if (!confirmed) return { ok: false, error: ALREADY_SET_UP };
    await emailRequests.request('mfa_enabled', user.id);
    return ok(codes);
  }
}

export class ReplaceRecoveryCodes {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated): Promise<Result<readonly string[], AppError>> {
    const { store, clock, ids } = this.#deps;
    const { user } = auth;
    const now = clock.now();
    const recent = recentProof(auth, now);
    if (!recent.ok) return recent;
    const factor = await store.transaction(({ secondFactors }) => secondFactors.find(user.id));
    if (!isSetUp(factor)) return { ok: false, error: NOT_SET_UP };
    const secret = await openSecret(this.#deps, factor);
    const codes = newRecoveryCodes();
    await store.transaction(async ({ secondFactors, audit }) => {
      await secondFactors.replaceRecoveryCodes(
        user.id,
        codes.map((code) => ({ id: ids.next(), hash: recoveryCodeHash(secret, code) })),
        now,
      );
      await audit.record({
        action: 'user.recovery_codes_replaced',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        occurredAt: now,
      });
    });
    return ok(codes);
  }
}

export class DisableSecondFactor {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated): Promise<Result<void, AppError>> {
    const { store, clock, emailRequests } = this.#deps;
    const { user } = auth;
    const now = clock.now();
    const recent = recentProof(auth, now);
    if (!recent.ok) return recent;
    const removed = await store.transaction(async ({ secondFactors, audit }) => {
      if (!(await secondFactors.remove(user.id))) return false;
      if (!user.hasSecondFactor) return false;
      await audit.record({
        action: 'user.mfa_disabled',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        occurredAt: now,
      });
      return true;
    });
    if (!removed) return { ok: false, error: NOT_SET_UP };
    await emailRequests.request('mfa_disabled', user.id);
    return ok(undefined);
  }
}
