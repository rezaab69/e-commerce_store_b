// The signed-in customer of a request to the Storefront API, from its `X-Customer-Token`, in the
// caller's open unit of work of the store (IDN-013). For this module's own routes and for those of
// other modules that act for a customer, such as claiming a cart (P4.3.5).
import { CUSTOMER_TOKEN_PATTERN } from '@sb/contracts';
import { type AppError, appError, err, ok, type Result } from '@sb/core';

import type { GetCustomerAccounts } from '../../tenancy/index.ts';
import type { CustomerRecord } from '../application/ports.ts';
import type { SignInUseCases } from '../application/sign-in.ts';

const ACCOUNTS_OFF = appError('forbidden', 'This store does not offer customer accounts.');

export class ShopperSessions {
  readonly #signIn: Pick<SignInUseCases, 'authenticate'>;
  readonly #accounts: Pick<GetCustomerAccounts, 'execute'>;

  constructor(
    signIn: Pick<SignInUseCases, 'authenticate'>,
    accounts: Pick<GetCustomerAccounts, 'execute'>,
  ) {
    this.#signIn = signIn;
    this.#accounts = accounts;
  }

  /** `forbidden` while the store has customer accounts turned off. */
  async offered(): Promise<Result<null, AppError>> {
    const { enabled } = await this.#accounts.execute();
    return enabled ? ok(null) : err(ACCOUNTS_OFF);
  }

  /** The customer; `unauthenticated` without the token of an open session of this store. */
  async customerOf(token: string | undefined): Promise<Result<CustomerRecord, AppError>> {
    const offered = await this.offered();
    if (!offered.ok) return offered;
    // A token of the wrong shape proves nothing, as a wrong one.
    return this.#signIn.authenticate(CUSTOMER_TOKEN_PATTERN.test(token ?? '') ? (token ?? '') : '');
  }
}
