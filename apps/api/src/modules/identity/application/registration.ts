// Sign-up and email verification (IDN-001; security §5.1). Requests that name an email answer the
// same whether or not it has an account; what differs is only which email the worker sends.
import { type AppError, ok, type Result, validationError } from '@sb/core';

import { normalizeEmail, preferredLocale } from '../domain/account.ts';
import { newPasswordIssues } from '../domain/credentials.ts';
import { isEmailedTokenUsable } from '../domain/sessions.ts';
import { admitAttempt, INVALID_LINK } from './outcomes.ts';
import type { IdentityDependencies } from './ports.ts';

export interface SignUpInput {
  readonly email: string;
  readonly password: string;
  readonly name: string;
  readonly locale?: string | undefined;
  readonly ip: string;
}

export class SignUp {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: SignUpInput): Promise<Result<void, AppError>> {
    const { limiter, breached, hasher, store, clock, ids, emailRequests, locales } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'sign_up', scope: 'ip', value: input.ip },
      { action: 'sign_up', scope: 'account', value: normalizeEmail(input.email) },
    ]);
    if (!admitted.ok) return admitted;
    const issues = newPasswordIssues(input.password, {
      breached: await breached.isBreached(input.password),
    });
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    // Hashed whether or not the account exists, so the time taken does not tell.
    const passwordHash = await hasher.hash(input.password);
    const account = await store.transaction(({ users }) =>
      users.insertIfAbsent({
        id: ids.next(),
        email: input.email.trim(),
        name: input.name.trim(),
        locale: preferredLocale(input.locale, locales),
        passwordHash,
        now: clock.now(),
      }),
    );
    await emailRequests.request(account.created ? 'verify_email' : 'account_exists', account.id);
    return ok(undefined);
  }
}

export class VerifyEmail {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(input: {
    readonly token: string;
    readonly ip: string;
  }): Promise<Result<void, AppError>> {
    const { limiter, tokens, store, clock } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'verify_email', scope: 'ip', value: input.ip },
    ]);
    if (!admitted.ok) return admitted;
    const tokenHash = tokens.hash(input.token);
    const now = clock.now();
    return store.transaction(async (repositories): Promise<Result<void, AppError>> => {
      const token = await repositories.tokens.findByTokenHash(tokenHash);
      if (token === null || !isEmailedTokenUsable(token, 'email_verification', now)) {
        return { ok: false, error: INVALID_LINK };
      }
      if (!(await repositories.tokens.consume(token.id, now))) {
        return { ok: false, error: INVALID_LINK };
      }
      await repositories.users.markEmailVerified(token.userId, now);
      return ok(undefined);
    });
  }
}

export class ResendVerification {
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
      { action: 'resend_verification', scope: 'ip', value: input.ip },
      { action: 'resend_verification', scope: 'account', value: email },
    ]);
    if (!admitted.ok) return admitted;
    const user = await store.transaction(({ users }) => users.findByEmail(email));
    if (user?.status === 'active' && user.emailVerifiedAt === null) {
      await emailRequests.request('verify_email', user.id);
    }
    return ok(undefined);
  }
}
