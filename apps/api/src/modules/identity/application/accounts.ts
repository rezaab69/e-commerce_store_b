// What other modules may know of accounts (system architecture §6.3): profiles looked up by
// identifier or email, and the account of an invited person (IDN-004). The tenancy module reads
// accounts through these use cases, never the `users` table.
import { type AppError, appError, ok, type Result, type Uuid, validationError } from '@sb/core';

import { normalizeEmail, preferredLocale } from '../domain/account.ts';
import { newPasswordIssues } from '../domain/credentials.ts';
import type { IdentityDependencies, User } from './ports.ts';

/** An account as other modules see it: never its password hash. */
export interface AccountProfile {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
  readonly active: boolean;
  readonly emailVerified: boolean;
}

function profileOf(user: User): AccountProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    locale: user.locale,
    active: user.status === 'active',
    emailVerified: user.emailVerifiedAt !== null,
  };
}

/** The answer when the invited address has an account already: sign in and accept instead. */
export const ACCOUNT_EXISTS = appError(
  'conflict',
  'This address has an account. Sign in to accept the invitation.',
  { meta: { reason: 'account_exists' } },
);

export class FindAccounts {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async byIds(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AccountProfile>> {
    if (ids.length === 0) return new Map();
    const found = await this.#deps.store.transaction(({ users }) => users.findByIds(ids));
    return new Map(found.map((user) => [user.id, profileOf(user)]));
  }

  async byEmail(email: string): Promise<AccountProfile | null> {
    const user = await this.#deps.store.transaction(({ users }) =>
      users.findByEmail(normalizeEmail(email)),
    );
    return user === null ? null : profileOf(user);
  }
}

export interface InvitedAccountInput {
  /** The invited address, which the invitation's token has proven the person controls. */
  readonly email: string;
  readonly name: string;
  readonly password: string;
  readonly locale?: string | undefined;
}

export class RegisterInvitedAccount {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /**
   * Creates the account of an invited person, its email already verified, and no organization of
   * its own: it joins the inviting one (TEN-001 applies to sign-up). `conflict` when the address
   * has an account.
   */
  async execute(input: InvitedAccountInput): Promise<Result<{ readonly userId: Uuid }, AppError>> {
    const { breached, hasher, store, clock, ids, locales } = this.#deps;
    const issues = newPasswordIssues(input.password, {
      breached: await breached.isBreached(input.password),
    }).map((issue) => ({ ...issue, path: `account.${issue.path}` }));
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const passwordHash = await hasher.hash(input.password);
    const now = clock.now();
    return store.transaction(async ({ users }) => {
      const account = await users.insertIfAbsent({
        id: ids.next(),
        email: input.email.trim(),
        name: input.name.trim(),
        locale: preferredLocale(input.locale, locales),
        passwordHash,
        now,
      });
      if (!account.created) return { ok: false, error: ACCOUNT_EXISTS };
      await users.markEmailVerified(account.id, now);
      return ok({ userId: account.id });
    });
  }
}
