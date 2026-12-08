// Creates the organization of every new account inside sign-up's transaction (P1.2.2; TEN-001),
// through the hook registry the identity module exports.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import { AccountCreationHooks } from '../../identity/index.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

@Injectable()
export class AccountOrganizationHook implements OnModuleInit {
  readonly #hooks: AccountCreationHooks;
  readonly #useCases: TenancyUseCases;

  constructor(hooks: AccountCreationHooks, @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases) {
    this.#hooks = hooks;
    this.#useCases = useCases;
  }

  onModuleInit(): void {
    this.#hooks.register((transaction, account) =>
      this.#useCases.createAccountOrganization.execute(transaction, account),
    );
  }
}
