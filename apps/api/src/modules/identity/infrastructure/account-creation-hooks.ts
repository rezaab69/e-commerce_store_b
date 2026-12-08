// Other modules act on a new account in the sign-up transaction by registering here: the tenancy
// module creates the account's organization (P1.2.2). The registry is how identity calls them
// without importing them; dependencies keep pointing from them to identity.
import { Injectable } from '@nestjs/common';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { CreatedAccount } from '../application/ports.ts';

export type AccountCreatedHook = (
  transaction: ControlTransaction,
  account: CreatedAccount,
) => Promise<void>;

@Injectable()
export class AccountCreationHooks {
  readonly #hooks: AccountCreatedHook[] = [];

  register(hook: AccountCreatedHook): void {
    this.#hooks.push(hook);
  }

  /** Runs every hook, in the order they were registered; the first failure ends the sign-up. */
  async run(transaction: ControlTransaction, account: CreatedAccount): Promise<void> {
    for (const hook of this.#hooks) await hook(transaction, account);
  }
}
