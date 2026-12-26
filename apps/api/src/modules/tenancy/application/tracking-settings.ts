// Settings → Tracking & consent (`GET, PATCH /settings/tracking`; SFR-011, SFR-012). The settings
// groups share the version of the settings row. The tenant interceptor has admitted the caller and
// opened the store's unit of work.
import { type AppError, err, invariant, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type { TrackingDocument } from '../domain/tracking-settings.ts';
import type {
  StoreSettingsRepository,
  TenancyDependencies,
  TrackingSettingsRecord,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
type TrackingSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: TrackingSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: TrackingSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readTracking'>,
): Promise<TrackingSettingsRecord> {
  const settings = await repository.readTracking();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetTrackingSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<TrackingSettingsRecord> {
    return read(this.#settings());
  }
}

export class UpdateTrackingSettings {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store'>;

  constructor(deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store'>) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  execute(
    storeId: Uuid,
    expectedVersion: number,
    changes: { readonly [K in keyof TrackingDocument]?: TrackingDocument[K] | undefined },
  ): Promise<Result<TrackingSettingsUpdate, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const store = await stores.find(storeId);
      if (store === null) return err(notFoundError('Store'));
      const repository = this.#deps.settings();
      const current = await read(repository);
      if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
      const document: TrackingDocument = {
        consent: changes.consent ?? current.consent,
        googleAnalyticsId: changes.googleAnalyticsId ?? current.googleAnalyticsId,
        metaPixelId: changes.metaPixelId ?? current.metaPixelId,
        tagManagerId: changes.tagManagerId ?? current.tagManagerId,
      };
      const settings = await repository.writeTracking(document, expectedVersion, now);
      // Another request changed the row between the read and the write.
      if (settings === null) return ok({ kind: 'conflict', current: await read(repository) });
      // The storefront keeps them with the store's profile (P3-WP9).
      await events.record({ type: 'store.updated', store, occurredAt: now });
      return ok({ kind: 'updated', settings });
    });
  }
}
