// Where apps hear of events (P8.3.2; ADR-027), for the webhooks module, which sends them. Asked for each
// event and each delivery, so that what a developer changes holds in every store at once.
import { topicsWithin } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import { permissionsOf, secretsOf } from './app-grants.ts';
import type { AppDependencies, AppKind, InstallationRecord } from './app-ports.ts';

interface AppListener {
  readonly kind: AppKind;
  readonly name: string;
  readonly url: string;
  /** What it asked to hear of and may read; nothing any more once it is uninstalled. */
  readonly topics: readonly string[];
}

export class AppListeners {
  readonly #deps: Pick<AppDependencies, 'clock' | 'registry' | 'secrets'> & {
    readonly installations: () => {
      /** Also those that are over. */
      everyOne(
        ids: readonly Uuid[],
      ): Promise<readonly (InstallationRecord & { readonly uninstalledAt: Date | null })[]>;
    };
  };

  constructor(
    deps: Pick<AppDependencies, 'clock' | 'registry' | 'secrets'> & {
      readonly installations: () => {
        everyOne(
          ids: readonly Uuid[],
        ): Promise<readonly (InstallationRecord & { readonly uninstalledAt: Date | null })[]>;
      };
    },
  ) {
    this.#deps = deps;
  }

  /** By installation, in the open unit of work; one whose app was deleted or wants none is left out. */
  async of(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, AppListener>> {
    const installations = await this.#deps.installations().everyOne(ids);
    const apps = await this.#deps.registry.transaction((records) =>
      records.apps.findMany(installations.map(({ appId }) => appId)),
    );
    const found = new Map<Uuid, AppListener>();
    for (const installation of installations) {
      const app = apps.find(({ id }) => id === installation.appId);
      if (app === undefined || app.events === null) continue;
      found.set(installation.id, {
        kind: app.kind,
        name: app.name,
        url: app.events.url,
        topics:
          installation.uninstalledAt === null
            ? topicsWithin(app.events.topics, permissionsOf(installation, app))
            : [],
      });
    }
    return found;
  }

  /** What signs for the app, the newest first; none when it is gone. In the open unit of work. */
  async secretsOf(id: Uuid): Promise<readonly string[]> {
    const [installation] = await this.#deps.installations().everyOne([id]);
    if (installation === undefined) return [];
    const app = await this.#deps.registry.transaction(({ apps }) => apps.find(installation.appId));
    return app === null ? [] : secretsOf(this.#deps, app);
  }

  /** Those that were uninstalled before `before`. */
  async over(ids: readonly Uuid[], before: Date): Promise<ReadonlySet<Uuid>> {
    const installations = await this.#deps.installations().everyOne(ids);
    return new Set(
      installations
        .filter(({ uninstalledAt }) => uninstalledAt !== null && uninstalledAt < before)
        .map(({ id }) => id),
    );
  }

  /** Who let it in; `null` for no installation of the store. */
  async installedBy(id: Uuid): Promise<Uuid | null> {
    return (await this.#deps.installations().everyOne([id]))[0]?.installedBy ?? null;
  }
}
