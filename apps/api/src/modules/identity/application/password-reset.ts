// Password reset through an emailed, single-use, 60-minute link (IDN-003; security §5.1). The
// request answers the same whether or not the address has an account; a reset ends every session.
import { type AppError, ok, type Result, validationError } from '@sb/core';

import { normalizeEmail } from '../domain/account.ts';
import { newPasswordIssues } from '../domain/credentials.ts';
import { isEmailedTokenUsable } from '../domain/sessions.ts';
import { admitAttempt, INVALID_LINK } from './outcomes.ts';
import type { IdentityDependencies } from './ports.ts';

export class RequestPasswordReset {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: {
    readonly email: string;
    readonly ip: string;
  }): Promise<Result<void, AppError>> {
    const { limiter, store, emailRequests } = this.#deps;
    const email = normalizeEmail(input.email);
    const admitted = await admitAttempt(limiter, [
      { action: 'forgot_password', scope: 'ip', value: input.ip },
      { action: 'forgot_password', scope: 'account', value: email },
    ]);
    if (!admitted.ok) return admitted;
    const user = await store.transaction(({ users }) => users.findByEmail(email));
    if (user?.status === 'active') await emailRequests.request('password_reset', user.id);
    return ok(undefined);
  }
}

export class ResetPassword {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: {
    readonly token: string;
    readonly password: string;
    readonly ip: string;
  }): Promise<Result<void, AppError>> {
    const { limiter, tokens, store, clock, breached, hasher } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'reset_password', scope: 'ip', value: input.ip },
    ]);
    if (!admitted.ok) return admitted;
    const tokenHash = tokens.hash(input.token);
    const found = await store.transaction(({ tokens: repository }) =>
      repository.findByTokenHash(tokenHash),
    );
    if (found === null || !isEmailedTokenUsable(found, 'password_reset', clock.now())) {
      return { ok: false, error: INVALID_LINK };
    }
    const issues = newPasswordIssues(input.password, {
      breached: await breached.isBreached(input.password),
    });
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const passwordHash = await hasher.hash(input.password);
    const now = clock.now();
    const email = await store.transaction(async (repositories) => {
      // Consumed in the same transaction as the change: a token used twice at once changes once.
      if (!(await repositories.tokens.consume(found.id, now))) return null;
      await repositories.users.setPasswordHash(found.userId, passwordHash, now);
      // Following the emailed link proves the address belongs to the user.
      await repositories.users.markEmailVerified(found.userId, now);
      await repositories.sessions.revokeAll(found.userId, now);
      await repositories.tokens.retireUnused(found.userId, 'password_reset', now);
      await repositories.audit.record({
        action: 'user.password_reset',
        actorId: found.userId,
        resourceType: 'user',
        resourceId: found.userId,
        occurredAt: now,
      });
      return (await repositories.users.findById(found.userId))?.email ?? null;
    });
    if (email === null) return { ok: false, error: INVALID_LINK };
    await limiter.clearFailures({
      action: 'sign_in',
      scope: 'account',
      value: normalizeEmail(email),
    });
    return ok(undefined);
  }
}
