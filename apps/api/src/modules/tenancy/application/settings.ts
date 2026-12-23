// The general settings of a store (TEN-005; `GET, PATCH /settings/general`). They join the
// store's name and time zone, kept on the store's row, with the rest, kept in its settings row;
// both change in one transaction, and the settings row's version covers both (API design §6.2).
// The tenant interceptor has admitted the caller and opened the store's unit of work.
import {
  type AppError,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { type BusinessAddress, generalSettingsIssues } from '../domain/general-settings.ts';
import { storeProfileIssues } from '../domain/store-profile.ts';
import type { GeneralSettingsRecord, Store, TenancyDependencies } from './ports.ts';

const STORE_NOT_FOUND = notFoundError('Store');

/** The general settings as the API shows them. */
export interface GeneralSettingsView extends GeneralSettingsRecord {
  readonly name: string;
  readonly timezone: string;
}

export interface GeneralSettingsChanges {
  readonly name?: string | undefined;
  readonly timezone?: string | undefined;
  readonly contactEmail?: string | undefined;
  readonly legalName?: string | undefined;
  readonly address?: BusinessAddress | undefined;
  readonly unitSystem?: GeneralSettingsRecord['unitSystem'] | undefined;
  readonly weightUnit?: GeneralSettingsRecord['weightUnit'] | undefined;
  readonly orderNumberPrefix?: string | undefined;
  readonly orderNumberSuffix?: string | undefined;
}

/** `conflict`: the settings changed since the version the caller read; `current` is how they are. */
export type GeneralSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: GeneralSettingsView }
  | { readonly kind: 'conflict'; readonly current: GeneralSettingsView };

function viewOf(store: Store, settings: GeneralSettingsRecord): GeneralSettingsView {
  return { ...settings, name: store.name, timezone: store.timezone };
}

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** The fields that were given. */
function defined<T extends object>(changes: T): Defined<T> {
  // Verified boundary: only entries whose value is not undefined remain.
  return Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as Defined<T>;
}

export class GetGeneralSettings {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(storeId: Uuid): Promise<Result<GeneralSettingsView, AppError>> {
    return this.#deps.store.transaction(async ({ stores }) => {
      const store = await stores.find(storeId);
      if (store === null) return { ok: false, error: STORE_NOT_FOUND };
      const settings = await this.#deps.settings().readGeneral();
      invariant(settings !== null, `Store ${storeId} has no settings row`);
      return ok(viewOf(store, settings));
    });
  }
}

/** The settings as they are written: the version is the row's, never written by a caller. */
function storedOf(record: GeneralSettingsRecord): Omit<GeneralSettingsRecord, 'version'> {
  return {
    contactEmail: record.contactEmail,
    legalName: record.legalName,
    address: record.address,
    unitSystem: record.unitSystem,
    weightUnit: record.weightUnit,
    orderNumberPrefix: record.orderNumberPrefix,
    orderNumberSuffix: record.orderNumberSuffix,
  };
}
export class UpdateGeneralSettings {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  execute(
    storeId: Uuid,
    expectedVersion: number,
    input: GeneralSettingsChanges,
  ): Promise<Result<GeneralSettingsUpdate, AppError>> {
    const now = this.#deps.clock.now();
    const changes = defined({ ...input, name: input.name?.trim() });
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const store = await stores.find(storeId);
      if (store === null) return { ok: false, error: STORE_NOT_FOUND };
      const repository = this.#deps.settings();
      const current = await repository.readGeneral();
      invariant(current !== null, `Store ${storeId} has no settings row`);
      // A stale form is answered with the current state before its contents are judged.
      if (current.version !== expectedVersion) {
        return ok({ kind: 'conflict', current: viewOf(store, current) });
      }
      const { name, timezone, ...settingsChanges } = changes;
      const next = { ...storedOf(current), ...settingsChanges };
      const issues = [...storeProfileIssues({ name, timezone }), ...generalSettingsIssues(next)];
      if (issues.length > 0) return { ok: false, error: validationError(issues) };

      const written = await repository.writeGeneral(next, expectedVersion, now);
      // Another request changed the row between the read and the write.
      if (written === null) {
        const latest = await repository.readGeneral();
        invariant(latest !== null, `Store ${storeId} has no settings row`);
        return ok({ kind: 'conflict', current: viewOf(store, latest) });
      }
      const storeChanges = defined({ name, timezone });
      if (Object.keys(storeChanges).length > 0) {
        await stores.update(storeId, storeChanges, now);
        // Shoppers see the store's name and zone (P3-WP9).
        await events.record({
          type: 'store.updated',
          store: { ...store, ...storeChanges },
          occurredAt: now,
        });
      }
      return ok({ kind: 'updated', settings: viewOf({ ...store, ...storeChanges }, written) });
    });
  }
}

/** Who the business behind the store is, for the content module's policies (P4-WP11). */
export class StoreBusiness {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  /** In the open unit of work; empty while the merchant has not set them. */
  async current(): Promise<Pick<GeneralSettingsRecord, 'legalName' | 'contactEmail' | 'address'>> {
    const general = await this.#settings().readGeneral();
    invariant(general !== null, 'The store of the unit of work has no settings row');
    const { legalName, contactEmail, address } = general;
    return { legalName, contactEmail, address };
  }
}
