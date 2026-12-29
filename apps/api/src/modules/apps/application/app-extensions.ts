// What the apps of a store add to its pages (P8.6.1, P8.6.2; ADR-030). A store shows what somebody
// there agreed to, as it was then; what the app no longer declares is gone from every store.
import type { AppExtension } from '@sb/contracts';
import { err, notFoundError, ok, type Uuid, validationError } from '@sb/core';

import type { AppDependencies, AppRecord, InstallationRecord } from './app-ports.ts';
import type { Outcome } from './ports.ts';

const NOT_FOUND = notFoundError('App');

const NOT_ITS_OWN = validationError([
  { path: 'active', code: 'not_found', message: 'The app has no such embed or pixel here.' },
]);

/** Of what was agreed to or reviewed, all that the app still declares. */
export const extensionsOf = (
  { extensions }: { readonly extensions: readonly AppExtension[] },
  app: Pick<AppRecord, 'extensions'>,
): readonly AppExtension[] =>
  extensions.filter(({ handle }) => app.extensions.some((one) => one.handle === handle));

/** What was on stays on when a store agrees again, unless it became something else. */
export function stillActive(
  installed: Pick<InstallationRecord, 'activeExtensions' | 'extensions'> | null,
  extensions: readonly AppExtension[],
): readonly string[] {
  if (installed === null) return [];
  return installed.activeExtensions.filter((active) => {
    const before = installed.extensions.find(({ handle }) => handle === active);
    const now = extensions.find(({ handle }) => handle === active);
    return now !== undefined && now.kind === before?.kind;
  });
}

export interface ShownExtension extends AppExtension {
  readonly appId: Uuid;
}

type Dependencies = Pick<AppDependencies, 'announce' | 'clock' | 'installations' | 'registry'>;

/** In the open unit of work of the store. */
export class AppExtensions {
  readonly #deps: Dependencies;

  constructor(deps: Dependencies) {
    this.#deps = deps;
  }

  /** What the storefront gets: every block, and the embeds and pixels that are switched on. */
  async shown(): Promise<readonly ShownExtension[]> {
    const installations = (await this.#deps.installations().list()).filter(
      ({ extensions }) => extensions.length > 0,
    );
    if (installations.length === 0) return [];
    const apps = await this.#deps.registry.transaction((records) =>
      records.apps.findMany(installations.map(({ appId }) => appId)),
    );
    return installations.flatMap((installation) => {
      const app = apps.find(({ id }) => id === installation.appId);
      if (app === undefined) return [];
      return extensionsOf(installation, app)
        .filter(
          ({ handle, kind }) => kind === 'block' || installation.activeExtensions.includes(handle),
        )
        .map((extension) => ({ ...extension, appId: app.id }));
    });
  }

  /** Switches on the embeds and pixels named, and every other off. */
  async activate(
    id: Uuid,
    active: readonly string[],
  ): Outcome<{ readonly appId: Uuid; readonly active: readonly string[] }> {
    const { announce, clock, installations, registry } = this.#deps;
    const installation = await installations().find(id);
    const app =
      installation === null
        ? null
        : await registry.transaction(({ apps }) => apps.find(installation.appId));
    if (installation === null || app === null) return err(NOT_FOUND);
    const handles = extensionsOf(installation, app)
      .filter(({ kind }) => kind !== 'block')
      .map(({ handle }) => handle);
    if (!active.every((handle) => handles.includes(handle))) return err(NOT_ITS_OWN);
    const changed = {
      ...installation,
      activeExtensions: handles.filter((handle) => active.includes(handle)),
      updatedAt: clock.now(),
    };
    await installations().update(changed);
    await announce('app.extensions_changed', changed);
    return ok({ appId: app.id, active: changed.activeExtensions });
  }
}
