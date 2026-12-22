// Settings → Customer accounts (IDN-013; `GET, PATCH /settings/customer-accounts`): whether shoppers
// can sign in to an account of the store. The settings groups share the version of the settings row,
// so a change of either makes a form of the other stale. The tenant interceptor has admitted the
// caller and opened the store's unit of work.
import { type AppError, err, invariant, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type {
  CustomerAccountsRecord,
  StoreSettingsRepository,
  TenancyDependencies,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
export type CustomerAccountsUpdate =
  | { readonly kind: 'updated'; readonly settings: CustomerAccountsRecord }
  | { readonly kind: 'conflict'; readonly current: CustomerAccountsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readCustomerAccounts'>,
): Promise<CustomerAccountsRecord> {
  const settings = await repository.readCustomerAccounts();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetCustomerAccounts {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<CustomerAccountsRecord> {
    return read(this.#settings());
  }
}

export class UpdateCustomerAccounts {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  execute(
    storeId: Uuid,
    expectedVersion: number,
    changes: { readonly enabled?: boolean | undefined },
  ): Promise<Result<CustomerAccountsUpdate, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const store = await stores.find(storeId);
      if (store === null) return err(notFoundError('Store'));
      const repository = this.#deps.settings();
      const current = await read(repository);
      if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
      const enabled = changes.enabled ?? current.enabled;
      const settings = await repository.writeCustomerAccounts({ enabled }, expectedVersion, now);
      // Another request changed the row between the read and the write.
      if (settings === null) return ok({ kind: 'conflict', current: await read(repository) });
      if (enabled !== current.enabled) {
        // The storefront keeps whether the store has accounts with the store's profile (P3-WP9).
        await events.record({ type: 'store.updated', store, occurredAt: now });
      }
      return ok({ kind: 'updated', settings });
    });
  }
}
