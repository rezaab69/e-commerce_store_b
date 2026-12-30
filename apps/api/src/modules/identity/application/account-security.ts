// What an account's owner sees of its protection: the second factor, the accounts elsewhere that
// open it, and who signed in, or tried to (IDN-009, IDN-010).
import { type AppError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { SIGN_IN_HISTORY_MS } from '../domain/sessions.ts';
import type {
  ExternalAccount,
  IdentityDependencies,
  SignInRecord,
  StoredPasskey,
} from './ports.ts';
import { recentProof } from './second-factor.ts';
import type { Authenticated } from './sessions.ts';

const HISTORY_LIMIT = 100;

export interface AccountSecurity {
  readonly enabledAt: Date | null;
  readonly recoveryCodesLeft: number;
  readonly externalAccounts: readonly ExternalAccount[];
  readonly passkeys: readonly StoredPasskey[];
}

export class GetAccountSecurity {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  execute({ user }: Authenticated): Promise<AccountSecurity> {
    return this.#deps.store.transaction(async ({ secondFactors, externalAccounts, passkeys }) => {
      const enabledAt = (await secondFactors.find(user.id))?.confirmedAt ?? null;
      return {
        enabledAt,
        recoveryCodesLeft: enabledAt === null ? 0 : await secondFactors.recoveryCodesLeft(user.id),
        externalAccounts: await externalAccounts.listFor(user.id),
        passkeys: await passkeys.listFor(user.id),
      };
    });
  }
}

export class ListSignIns {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  execute({ user }: Authenticated): Promise<readonly SignInRecord[]> {
    const since = new Date(this.#deps.clock.now().getTime() - SIGN_IN_HISTORY_MS);
    return this.#deps.store.transaction(({ signIns }) =>
      signIns.listSince(user.id, since, HISTORY_LIMIT),
    );
  }
}

export class RemoveExternalAccount {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  async execute(auth: Authenticated, id: Uuid): Promise<Result<void, AppError>> {
    const { store, clock } = this.#deps;
    const now = clock.now();
    const recent = recentProof(auth, now);
    if (!recent.ok) return recent;
    const removed = await store.transaction(async ({ externalAccounts, audit }) => {
      if (!(await externalAccounts.remove(auth.user.id, id))) return false;
      await audit.record({
        action: 'user.external_account_removed',
        actorId: auth.user.id,
        resourceType: 'user',
        resourceId: auth.user.id,
        occurredAt: now,
      });
      return true;
    });
    return removed ? ok(undefined) : { ok: false, error: notFoundError('External account') };
  }
}
