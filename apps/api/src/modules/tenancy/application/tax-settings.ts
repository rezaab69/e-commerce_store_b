// Settings → Taxes (TAX-001, TAX-002; `GET, PATCH /settings/taxes`): whether the store's prices
// contain their tax and whether shipping is taxed. The rates belong to the tax module, which reads
// these settings and the store's own place, the destination of last resort (commerce flows §10).
// The settings groups share the version of the settings row. The tenant interceptor has admitted
// the caller and opened the store's unit of work.
import { type AppError, invariant, ok, type Result } from '@sb/core';

import type { StoreSettingsRepository, TaxSettingsRecord, TenancyDependencies } from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
export type TaxSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: TaxSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: TaxSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readTaxes'>,
): Promise<TaxSettingsRecord> {
  const settings = await repository.readTaxes();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetTaxSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<TaxSettingsRecord> {
    return read(this.#settings());
  }

  /** The region of the store's address as the merchant wrote it: a name or a code, or empty. */
  async storeRegion(): Promise<string> {
    return (await this.#settings().readGeneral())?.address.region ?? '';
  }
}

export class UpdateTaxSettings {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  async execute(
    expectedVersion: number,
    changes: {
      readonly pricesIncludeTax?: boolean | undefined;
      readonly taxShipping?: boolean | undefined;
    },
  ): Promise<Result<TaxSettingsUpdate, AppError>> {
    const repository = this.#deps.settings();
    const current = await read(repository);
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const settings = await repository.writeTaxes(
      {
        pricesIncludeTax: changes.pricesIncludeTax ?? current.pricesIncludeTax,
        taxShipping: changes.taxShipping ?? current.taxShipping,
      },
      expectedVersion,
      this.#deps.clock.now(),
    );
    // Another request changed the row between the read and the write.
    return ok(
      settings === null
        ? { kind: 'conflict', current: await read(repository) }
        : { kind: 'updated', settings },
    );
  }
}
