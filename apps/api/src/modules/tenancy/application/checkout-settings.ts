// Settings → Checkout (CHK-011; `GET, PATCH /settings/checkout`): which fields the checkout asks
// for, notes, marketing and terms. The settings groups share the version of the settings row. The
// tenant interceptor has admitted the caller and opened the store's unit of work.
import { type AppError, err, invariant, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type { CheckoutDocument } from '../domain/checkout-settings.ts';
import type {
  CheckoutSettingsRecord,
  StoreSettingsRepository,
  TenancyDependencies,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
export type CheckoutSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: CheckoutSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: CheckoutSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readCheckout'>,
): Promise<CheckoutSettingsRecord> {
  const settings = await repository.readCheckout();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetCheckoutSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<CheckoutSettingsRecord> {
    return read(this.#settings());
  }
}

export class UpdateCheckoutSettings {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  execute(
    storeId: Uuid,
    expectedVersion: number,
    changes: { readonly [K in keyof CheckoutDocument]?: CheckoutDocument[K] | undefined },
  ): Promise<Result<CheckoutSettingsUpdate, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const store = await stores.find(storeId);
      if (store === null) return err(notFoundError('Store'));
      const repository = this.#deps.settings();
      const current = await read(repository);
      if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
      const document: CheckoutDocument = {
        phone: changes.phone ?? current.phone,
        company: changes.company ?? current.company,
        orderNotes: changes.orderNotes ?? current.orderNotes,
        marketingOptIn: changes.marketingOptIn ?? current.marketingOptIn,
        termsRequired: changes.termsRequired ?? current.termsRequired,
        captureMode: changes.captureMode ?? current.captureMode,
        recovery: changes.recovery ?? current.recovery,
      };
      const settings = await repository.writeCheckout(document, expectedVersion, now);
      // Another request changed the row between the read and the write.
      if (settings === null) return ok({ kind: 'conflict', current: await read(repository) });
      // The storefront keeps them with the store's profile (P3-WP9).
      await events.record({ type: 'store.updated', store, occurredAt: now });
      return ok({ kind: 'updated', settings });
    });
  }
}
