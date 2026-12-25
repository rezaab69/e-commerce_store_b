// Settings → Invoices (`GET, PATCH /settings/invoices`; ORD-006). The settings groups share
// the version of the settings row. The tenant interceptor has admitted the caller and opened the
// store's unit of work.
import { type AppError, invariant, ok, type Result } from '@sb/core';

import type { InvoiceDocument } from '../domain/invoice-settings.ts';
import type {
  StoreSettingsRepository,
  TenancyDependencies,
  InvoiceSettingsRecord,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
type InvoiceSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: InvoiceSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: InvoiceSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readInvoices'>,
): Promise<InvoiceSettingsRecord> {
  const settings = await repository.readInvoices();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetInvoiceSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<InvoiceSettingsRecord> {
    return read(this.#settings());
  }
}

export class UpdateInvoiceSettings {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings'>;

  constructor(deps: Pick<TenancyDependencies, 'clock' | 'settings'>) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  async execute(
    expectedVersion: number,
    changes: { readonly [K in keyof InvoiceDocument]?: InvoiceDocument[K] | undefined },
  ): Promise<Result<InvoiceSettingsUpdate, AppError>> {
    const repository = this.#deps.settings();
    const current = await read(repository);
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const document: InvoiceDocument = {
      numbering: changes.numbering ?? current.numbering,
      prefix: changes.prefix ?? current.prefix,
      taxId: changes.taxId ?? current.taxId,
      footer: changes.footer ?? current.footer,
    };
    const now = this.#deps.clock.now();
    const settings = await repository.writeInvoices(document, expectedVersion, now);
    // Another request changed the row between the read and the write.
    return settings === null
      ? ok({ kind: 'conflict', current: await read(repository) })
      : ok({ kind: 'updated', settings });
  }
}
