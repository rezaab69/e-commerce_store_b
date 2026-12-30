// The marketplace's apps (P8.5.1; ADR-029): what a partner sends for review, and what stores find.
// The review itself is the platform console's.
import { appError, encodeTypeId, err, ID_PREFIXES, ok, type Uuid } from '@sb/core';

import type {
  AppDependencies,
  AppDeveloper,
  ListingRecord,
  ListingSearch,
  ListingText,
} from './app-ports.ts';
import { APP_NOT_FOUND, type AppManager, NOT_A_PARTNER } from './organization-apps.ts';
import type { Outcome } from './ports.ts';

const LISTINGS_SHOWN = 50;

const CUSTOM_APP = appError('conflict', 'A custom app is for its one store.', {
  meta: { reason: 'custom_app' },
});

export interface MarketplaceEntry {
  readonly listing: ListingRecord;
  readonly developer: AppDeveloper;
  readonly isInstalled: boolean;
}

type Dependencies = Pick<
  AppDependencies,
  'clock' | 'developers' | 'ids' | 'installations' | 'registry'
> & { readonly isPartner: (organizationId: Uuid) => Promise<boolean> };

export class AppListings {
  readonly #deps: Dependencies;

  constructor(deps: Dependencies) {
    this.#deps = deps;
  }

  listOf(organizationId: Uuid): Promise<readonly ListingRecord[]> {
    return this.#deps.registry.transaction(({ listings }) =>
      listings.listOf(organizationId, LISTINGS_SHOWN),
    );
  }

  async submit(
    { organizationId, userId }: AppManager,
    appId: Uuid,
    text: ListingText,
  ): Outcome<ListingRecord> {
    const { clock, ids, isPartner, registry } = this.#deps;
    if (!(await isPartner(organizationId))) return err(NOT_A_PARTNER);
    const now = clock.now();
    return registry.transaction(async ({ apps, audit, listings }) => {
      await apps.lock(organizationId);
      const app = await apps.find(appId);
      if (app?.organizationId !== organizationId) return err(APP_NOT_FOUND);
      if (app.kind === 'custom') return err(CUSTOM_APP);
      const listing: ListingRecord = {
        ...text,
        id: ids.next(),
        appId,
        organizationId,
        name: app.name,
        permissions: app.permissions,
        eventTopics: app.events?.topics ?? [],
        extensions: app.extensions,
        status: 'waiting',
        note: null,
        createdAt: now,
        decidedAt: null,
      };
      await listings.replaceOpen(appId, now);
      await listings.insert(listing);
      await audit({
        action: 'app_listing.submitted',
        userId,
        organizationId,
        appId,
        summary: { name: app.name, permissions: app.permissions },
        occurredAt: now,
      });
      return ok(listing);
    });
  }

  /** Stores that have the app keep it. */
  withdraw({ organizationId, userId }: AppManager, appId: Uuid): Outcome<void> {
    const now = this.#deps.clock.now();
    return this.#deps.registry.transaction(async ({ apps, audit, listings }) => {
      await apps.lock(organizationId);
      const app = await apps.find(appId);
      if (app?.organizationId !== organizationId) return err(APP_NOT_FOUND);
      if (!(await listings.withdraw(appId, now))) return err(APP_NOT_FOUND);
      await audit({
        action: 'app_listing.withdrawn',
        userId,
        organizationId,
        appId,
        summary: { name: app.name },
        occurredAt: now,
      });
      return ok(undefined);
    });
  }

  /** In the open unit of work of the store that looks. */
  async search(what: ListingSearch): Promise<readonly MarketplaceEntry[]> {
    const { registry } = this.#deps;
    return this.#entries(await registry.transaction(({ listings }) => listings.search(what)));
  }

  async detail(storeId: Uuid, appId: Uuid): Outcome<MarketplaceEntry & { installUrl: string }> {
    const { registry } = this.#deps;
    const listing = await registry.transaction(({ listings }) => listings.listed(appId));
    const [entry] = await this.#entries(listing === null ? [] : [listing]);
    if (entry === undefined) return err(APP_NOT_FOUND);
    // The app begins its installation: only it knows the state and the verifier of it.
    const url = new URL(entry.listing.installUrl);
    url.searchParams.set('store_id', encodeTypeId(ID_PREFIXES.store, storeId));
    return ok({ ...entry, installUrl: url.href });
  }

  async #entries(listings: readonly ListingRecord[]): Promise<readonly MarketplaceEntry[]> {
    if (listings.length === 0) return [];
    const { developers, installations } = this.#deps;
    const [makers, installed] = await Promise.all([
      developers([...new Set(listings.map(({ organizationId }) => organizationId))]),
      installations().list(),
    ]);
    const there = new Set(installed.map(({ appId }) => appId));
    return listings.map((listing) => ({
      listing,
      developer: makers.get(listing.organizationId) ?? { name: listing.name, websiteUrl: null },
      isInstalled: there.has(listing.appId),
    }));
  }
}
