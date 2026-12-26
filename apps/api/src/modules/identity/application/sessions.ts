// Sign-in, sign-out and the caller's sessions (IDN-002, IDN-006; security §5.1).
import { type AppError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { challengeRequired, FAILURE_MEMORY_SECONDS, signInDelayMs } from '../domain/abuse.ts';
import { normalizeEmail } from '../domain/account.ts';
import { isSessionActive, needsTouch } from '../domain/sessions.ts';
import {
  admitAttempt,
  CHALLENGE_REQUIRED,
  INVALID_CREDENTIALS,
  NOT_FOR_VISITS,
  NOT_SIGNED_IN,
} from './outcomes.ts';
import type { AttemptSubject, IdentityDependencies, StoredSession, User } from './ports.ts';
import { type SignedIn, type SignInRequest, startSession } from './session-start.ts';
import { SupportVisits } from './support-visits.ts';

/** The most sessions listed; far more than one person keeps open within the idle timeout. */
const SESSION_LIST_LIMIT = 100;

export interface SignInInput extends SignInRequest {
  readonly email: string;
  readonly password: string;
  readonly challengeToken?: string | undefined;
}

/** A request's signed-in user and session. */
export interface Authenticated {
  readonly user: User;
  readonly session: StoredSession;
}

/**
 * Whether the password is the account's (security §5.1), slowed down and limited for whoever keeps
 * guessing: the same answer for an unknown address, a wrong password and a disabled account.
 */
export async function provePassword(
  deps: IdentityDependencies,
  input: Omit<SignInInput, 'presentedToken' | 'deviceToken'>,
): Promise<Result<User, AppError>> {
  const { limiter, sleep, bot, store, hasher } = deps;
  const fromIp: AttemptSubject = { action: 'sign_in', scope: 'ip', value: input.ip };
  const account: AttemptSubject = {
    action: 'sign_in',
    scope: 'account',
    value: normalizeEmail(input.email),
  };
  const admitted = await admitAttempt(limiter, [fromIp, account]);
  if (!admitted.ok) return admitted;
  const failures = Math.max(await limiter.failures(account), await limiter.failures(fromIp));
  await sleep(signInDelayMs(failures));
  if (challengeRequired(failures) && !(await bot.verify(input.challengeToken, input.ip))) {
    return { ok: false, error: CHALLENGE_REQUIRED };
  }
  const user = await store.transaction(({ users }) => users.findByEmail(account.value));
  const matches = await hasher.verify(user?.passwordHash ?? null, input.password);
  if (user === null || !matches || user.status !== 'active') {
    const reason =
      user === null ? 'unknown_account' : matches ? 'inactive_account' : 'wrong_password';
    await Promise.all([
      limiter.recordFailure(account, FAILURE_MEMORY_SECONDS),
      limiter.recordFailure(fromIp, FAILURE_MEMORY_SECONDS),
      // Attempts the limiter refused above are not recorded: an attack cannot flood the log.
      store.transaction(async ({ audit, signIns }) => {
        if (user !== null && !matches) {
          await signIns.record({
            id: deps.ids.next(),
            userId: user.id,
            outcome: 'wrong_password',
            method: 'password',
            ip: input.ip,
            userAgent: input.userAgent,
            occurredAt: deps.clock.now(),
          });
        }
        await audit.record({
          action: 'user.sign_in_failed',
          actorId: null,
          resourceType: 'user',
          resourceId: user?.id ?? null,
          summary: { reason },
          occurredAt: deps.clock.now(),
        });
      }),
    ]);
    return { ok: false, error: INVALID_CREDENTIALS };
  }
  await limiter.clearFailures(account);
  return ok(user);
}

export class SignIn {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: SignInInput): Promise<Result<SignedIn, AppError>> {
    const { hasher } = this.#deps;
    const proven = await provePassword(this.#deps, input);
    if (!proven.ok) return proven;
    const user = proven.value;
    const upgraded = hasher.needsRehash(user.passwordHash)
      ? await hasher.hash(input.password)
      : null;
    return ok(
      await startSession(this.#deps, user, input, {
        method: 'password',
        secondFactor: false,
        alongside: async ({ users }, now) => {
          if (upgraded !== null) await users.setPasswordHash(user.id, upgraded, now);
        },
      }),
    );
  }
}

export class SignOut {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(presentedToken: string | undefined): Promise<void> {
    if (presentedToken === undefined) return;
    const { tokens, clock, store } = this.#deps;
    const tokenHash = tokens.hash(presentedToken);
    const visitId = await store.transaction(async ({ sessions, audit }) => {
      const session = await sessions.findByTokenHash(tokenHash);
      if (session === null) return null;
      if (session.support !== null) return session.support.visitId;
      const now = clock.now();
      if (!(await sessions.revoke(session.userId, session.id, now))) return null;
      await audit.record({
        action: 'user.signed_out',
        actorId: session.userId,
        resourceType: 'session',
        resourceId: session.id,
        occurredAt: now,
      });
      return null;
    });
    if (visitId !== null) await new SupportVisits(this.#deps).end(visitId, null);
  }
}

export class AuthenticateSession {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /**
   * The person of a request. A visit of platform staff is nobody's account: whatever acts on an
   * account refuses it, and only who asks for `visits` gets one, with the store it is for.
   */
  async execute(
    presentedToken: string | undefined,
    { visits = false }: { readonly visits?: boolean } = {},
  ): Promise<Result<Authenticated, AppError>> {
    if (presentedToken === undefined) return { ok: false, error: NOT_SIGNED_IN };
    const { tokens, clock, store } = this.#deps;
    const tokenHash = tokens.hash(presentedToken);
    const now = clock.now();
    const found = await store.transaction(async ({ sessions, users }) => {
      const session = await sessions.findByTokenHash(tokenHash);
      if (session === null || !isSessionActive(session, now)) return null;
      // The password alone opens nothing where a code is needed as well.
      if (session.pendingUntil !== null) return null;
      const user = await users.findById(session.userId);
      if (user?.status !== 'active') return null;
      if (!needsTouch(session, now)) return { user, session };
      await sessions.touch(session.id, now);
      return { user, session: { ...session, lastSeenAt: now } };
    });
    if (found === null) return { ok: false, error: NOT_SIGNED_IN };
    return found.session.support !== null && !visits
      ? { ok: false, error: NOT_FOR_VISITS }
      : ok(found);
  }
}

export class ListSessions {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(
    auth: Authenticated,
  ): Promise<readonly (StoredSession & { readonly current: boolean })[]> {
    const now = this.#deps.clock.now();
    const sessions = await this.#deps.store.transaction(({ sessions: repository }) =>
      repository.listActive(auth.user.id, now, SESSION_LIST_LIMIT),
    );
    return sessions.map((session) => ({ ...session, current: session.id === auth.session.id }));
  }
}

export class RevokeSession {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** Another user's session is `not_found`, exactly like one that does not exist. */
  async execute(
    auth: Authenticated,
    sessionId: Uuid,
  ): Promise<Result<{ readonly wasCurrent: boolean }, AppError>> {
    const now = this.#deps.clock.now();
    const revoked = await this.#deps.store.transaction(async ({ sessions, audit }) => {
      if (!(await sessions.revoke(auth.user.id, sessionId, now))) return false;
      await audit.record({
        action: 'session.revoked',
        actorId: auth.user.id,
        resourceType: 'session',
        resourceId: sessionId,
        occurredAt: now,
      });
      return true;
    });
    if (!revoked) return { ok: false, error: notFoundError('Session') };
    return ok({ wasCurrent: sessionId === auth.session.id });
  }
}

export class RevokeOtherSessions {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated): Promise<void> {
    const now = this.#deps.clock.now();
    await this.#deps.store.transaction(async ({ sessions, audit }) => {
      await sessions.revokeAll(auth.user.id, now, auth.session.id);
      await audit.record({
        action: 'user.other_sessions_revoked',
        actorId: auth.user.id,
        resourceType: 'user',
        resourceId: auth.user.id,
        occurredAt: now,
      });
    });
  }
}
