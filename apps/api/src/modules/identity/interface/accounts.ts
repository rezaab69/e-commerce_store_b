// The accounts other modules may read and create (system architecture §6.3): the tenancy module
// shows members by name and email and creates the account of an invited person (IDN-004).
import { Inject, Injectable } from '@nestjs/common';
import type { AppError, Result, Uuid } from '@sb/core';

import type { AccountProfile, InvitedAccountInput } from '../application/accounts.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';

export type { AccountProfile, InvitedAccountInput } from '../application/accounts.ts';

@Injectable()
export class IdentityAccounts {
  readonly #useCases: IdentityUseCases;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases) {
    this.#useCases = useCases;
  }

  /** The profiles of the accounts that exist among `ids`. */
  byIds(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AccountProfile>> {
    return this.#useCases.findAccounts.byIds(ids);
  }

  /** The account of `email`, compared without case; `null` when it has none. */
  byEmail(email: string): Promise<AccountProfile | null> {
    return this.#useCases.findAccounts.byEmail(email);
  }

  /** Creates the verified account of an invited address; `conflict` when it has one. */
  registerInvited(
    input: InvitedAccountInput,
  ): Promise<Result<{ readonly userId: Uuid }, AppError>> {
    return this.#useCases.registerInvitedAccount.execute(input);
  }
}
