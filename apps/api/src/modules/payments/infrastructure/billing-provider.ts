// The platform's own payments (P7-WP2; ADR-025): a merchant pays an invoice of the platform through
// the same adapters as a shopper pays a store, with the platform's own account instead of a
// store's. Nothing of it touches the stores' payment tables.
import { ok, type Result } from '@sb/core';

import type { BillingProvider, BillingProviderFailure } from '../../billing/index.ts';
import type {
  PaymentProvider,
  ProviderAccount,
  ProviderFailure,
  ProviderPayment,
} from '../application/provider.ts';

const failed = ({ kind, code }: ProviderFailure): Result<never, BillingProviderFailure> => ({
  ok: false,
  error: { kind, code },
});

const isOver = ({ status }: ProviderPayment): boolean =>
  status === 'failed' || status === 'canceled';

export class AccountBillingProvider implements BillingProvider {
  readonly #provider: PaymentProvider;
  readonly #account: ProviderAccount;

  constructor(provider: PaymentProvider, account: ProviderAccount) {
    this.#provider = provider;
    this.#account = account;
  }

  get name(): string {
    return this.#provider.name;
  }

  async create({
    amount,
    description,
    reference,
    returnUrl,
  }: Parameters<BillingProvider['create']>[0]): ReturnType<BillingProvider['create']> {
    const created = await this.#provider.create(this.#account, {
      amount,
      description,
      reference,
      returnUrl,
      idempotencyKey: reference,
    });
    if (!created.ok) return failed(created.error);
    const { redirectUrl, ref } = created.value;
    return redirectUrl === null
      ? failed({ kind: 'refused', code: 'no_page' })
      : ok({ ref, redirectUrl });
  }

  async status(
    ref: string,
    amount: Parameters<BillingProvider['status']>[1],
  ): ReturnType<BillingProvider['status']> {
    const known = await this.#provider.retrieve(this.#account, { ref, amount });
    if (!known.ok) return failed(known.error);
    switch (known.value.status) {
      case 'authorized':
        return ok('held');
      case 'captured':
        return ok('taken');
      case 'requires_action':
        return ok('waiting');
      case 'failed':
      case 'canceled':
        return ok('failed');
    }
  }

  async take(
    ref: string,
    amount: Parameters<BillingProvider['take']>[1],
  ): ReturnType<BillingProvider['take']> {
    const taken = await this.#provider.capture(this.#account, { ref, amount });
    if (!taken.ok) return failed(taken.error);
    if (isOver(taken.value)) return ok('failed' as const);
    return taken.value.status === 'captured'
      ? ok('taken' as const)
      : failed({ kind: 'unavailable', code: 'not_captured' });
  }
}
