// Sign-in, sign-out and the caller's sessions (IDN-002, IDN-006; security §5.1).
import { type AppError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { challengeRequired, FAILURE_MEMORY_SECONDS, signInDelayMs } from '../domain/abuse.ts';
import { normalizeEmail } from '../domain/account.ts';
import { isSessionActive, needsTouch, newSessionTimes } from '../domain/sessions.ts';
import {
  admitAttempt,
  CHALLENGE_REQUIRED,
  INVALID_CREDENTIALS,
  NOT_SIGNED_IN,
} from './outcomes.ts';
import type { AttemptSubject, IdentityDependencies, StoredSession, User } from './ports.ts';

/** The most sessions listed; far more than one person keeps open within the idle timeout. */
const SESSION_LIST_LIMIT = 100;

export interface SignInInput {
  readonly email: string;
  readonly password: string;
  readonly challengeToken?: string | undefined;
  readonly ip: string;
  readonly userAgent: string | null;
  /** The session token the request carried, which sign-in replaces. */
  readonly presentedToken?: string | undefined;
}

export interface SignedIn {
  readonly user: User;
  /** `token` goes into the cookie and nowhere else. */
  readonly session: { readonly id: Uuid; readonly token: string; readonly expiresAt: Date };
}

/** A request's signed-in user and session. */
export interface Authenticated {
  readonly user: User;
  readonly session: StoredSession;
}

export class SignIn {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: SignInInput): Promise<Result<SignedIn, AppError>> {
    const { limiter, sleep, bot, store, hasher } = this.#deps;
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
        store.transaction(({ audit }) =>
          audit.record({
            action: 'user.sign_in_failed',
            actorId: null,
            resourceType: 'user',
            resourceId: user?.id ?? null,
            summary: { reason },
            occurredAt: this.#deps.clock.now(),
          }),
        ),
      ]);
      return { ok: false, error: INVALID_CREDENTIALS };
    }
    await limiter.clearFailures(account);
    return ok(await this.#startSession(user, input));
  }

  async #startSession(user: User, input: SignInInput): Promise<SignedIn> {
    const { hasher, clock, ids, tokens, store } = this.#deps;
    const upgraded = hasher.needsRehash(user.passwordHash)
      ? await hasher.hash(input.password)
      : null;
    const now = clock.now();
    const secret = tokens.create();
    const times = newSessionTimes(now);
    const id = ids.next();
    await store.transaction(async ({ sessions, users, audit }) => {
      // A new session at sign-in: whatever session the request carried ends (threat T3).
      if (input.presentedToken !== undefined) {
        const presented = await sessions.findByTokenHash(tokens.hash(input.presentedToken));
        if (presented !== null) await sessions.revoke(presented.userId, presented.id, now);
      }
      await sessions.insert({
        id,
        userId: user.id,
        tokenHash: secret.hash,
        ip: input.ip,
        userAgent: input.userAgent,
        ...times,
        revokedAt: null,
      });
      await users.recordSignIn(user.id, now);
      if (upgraded !== null) await users.setPasswordHash(user.id, upgraded, now);
      await audit.record({
        action: 'user.signed_in',
        actorId: user.id,
        resourceType: 'session',
        resourceId: id,
        occurredAt: now,
      });
    });
    return { user, session: { id, token: secret.token, expiresAt: times.expiresAt } };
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
    await store.transaction(async ({ sessions, audit }) => {
      const session = await sessions.findByTokenHash(tokenHash);
      if (session === null) return;
      const now = clock.now();
      if (!(await sessions.revoke(session.userId, session.id, now))) return;
      await audit.record({
        action: 'user.signed_out',
        actorId: session.userId,
        resourceType: 'session',
        resourceId: session.id,
        occurredAt: now,
      });
    });
  }
}

export class AuthenticateSession {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(presentedToken: string | undefined): Promise<Result<Authenticated, AppError>> {
    if (presentedToken === undefined) return { ok: false, error: NOT_SIGNED_IN };
    const { tokens, clock, store } = this.#deps;
    const tokenHash = tokens.hash(presentedToken);
    const now = clock.now();
    const found = await store.transaction(async ({ sessions, users }) => {
      const session = await sessions.findByTokenHash(tokenHash);
      if (session === null || !isSessionActive(session, now)) return null;
      const user = await users.findById(session.userId);
      if (user?.status !== 'active') return null;
      if (!needsTouch(session, now)) return { user, session };
      await sessions.touch(session.id, now);
      return { user, session: { ...session, lastSeenAt: now } };
    });
    return found === null ? { ok: false, error: NOT_SIGNED_IN } : ok(found);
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
