// The store's theme as the Storefront API shows it (P3-WP3; storefront §6, §11): the published
// instance, or with a preview token the draft it names, which for an instance with unpublished
// changes is its working copy. Read in the caller's open unit of work.
import { invariant, type Uuid } from '@sb/core';

import type { InstanceRecord, JsonObject, TemplateRecord, ThemesDependencies } from './ports.ts';

export interface ShownTheme {
  /** The instance of the library, also when its working copy is what is shown. */
  readonly id: Uuid;
  readonly slug: string;
  readonly major: number;
  readonly themeVersion: string;
  readonly settings: JsonObject;
  /** Whose templates to read: the instance, or its working copy. */
  readonly source: Uuid;
}

/** Exported by `index.ts`. */
export class ShownThemes {
  readonly #deps: Pick<ThemesDependencies, 'themes' | 'catalog'>;

  constructor(deps: Pick<ThemesDependencies, 'themes' | 'catalog'>) {
    this.#deps = deps;
  }

  /** What shoppers see; `null` before the store has a theme. */
  async published(): Promise<ShownTheme | null> {
    const instance = await this.#deps.themes().published();
    return instance === null ? null : this.#shown(instance, instance);
  }

  /** The instance with its unpublished changes; `null` when the library has no such instance. */
  async draft(instanceId: Uuid): Promise<ShownTheme | null> {
    const instance = await this.#deps.themes().find(instanceId);
    if (instance?.workingCopyOf !== null) return null;
    const workingCopy = instance.hasWorkingCopy
      ? await this.#deps.themes().workingCopyOf(instanceId)
      : null;
    return this.#shown(instance, workingCopy ?? instance);
  }

  /** The keys of the theme's templates and section groups. */
  async templateKeys(theme: ShownTheme): Promise<readonly string[]> {
    return (await this.#deps.themes().templates(theme.source)).map(({ key }) => key);
  }

  template(theme: ShownTheme, key: string): Promise<TemplateRecord | null> {
    return this.#deps.themes().template(theme.source, key);
  }

  async #shown(instance: InstanceRecord, source: InstanceRecord): Promise<ShownTheme> {
    const theme = await this.#deps.catalog.entry(instance.themeId);
    const current = theme?.majors.find(({ major }) => major === instance.major);
    // The platform ships every major its stores' instances pin (storefront §13).
    invariant(
      theme !== null && current !== undefined,
      `The catalog has major ${String(instance.major)} of the theme of ${instance.id}`,
    );
    return {
      id: instance.id,
      slug: theme.slug,
      major: instance.major,
      themeVersion: current.version,
      settings: source.settings,
      source: source.id,
    };
  }
}
