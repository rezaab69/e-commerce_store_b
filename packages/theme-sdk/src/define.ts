// Theme, section and block definitions (storefront §3): a theme's code declares its schemas with
// these, and its components receive settings, blocks and loader data typed from them.
import type {
  AnySectionDefinition,
  BlockDefinition,
  NoSettings,
  SectionDefinition,
  SectionInput,
  ThemeInput,
  ThemeMigration,
} from './definitions.ts';
import { buildManifest, type ThemeManifest } from './document/manifest.ts';
import type { SettingsSchema } from './settings.ts';
import { checkCatalogs, type MessageTree } from './text.ts';

/** Declares a block that sections can accept. */
export function defineBlock<
  const T extends string,
  const S extends SettingsSchema = NoSettings,
>(definition: {
  readonly type: T;
  readonly name: string;
  readonly settings?: S;
  readonly limit?: number;
}): BlockDefinition<T, S> {
  return Object.freeze({
    ...definition,
    kind: 'block' as const,
    settings: definition.settings ?? ({} as S),
  });
}

/**
 * Declares a section: its schema, its presets, an optional loader and its component, whose props
 * are typed from all three.
 */
export function defineSection<
  const T extends string,
  const S extends SettingsSchema = NoSettings,
  const B extends readonly BlockDefinition[] = readonly [],
  D = null,
>(definition: SectionInput<T, S, B, D>): SectionDefinition<T, S, B, D> {
  return Object.freeze({
    ...definition,
    kind: 'section' as const,
    settings: definition.settings ?? ({} as S),
    blocks: definition.blocks ?? ([] as unknown as B),
    presets: definition.presets ?? [],
  });
}

export interface ThemeDefinition<S extends SettingsSchema = SettingsSchema> {
  readonly kind: 'theme';
  readonly name: string;
  readonly version: string;
  readonly settings: S;
  /** The theme's sections by type, for the runtime's registry. */
  readonly sections: Readonly<Record<string, AnySectionDefinition>>;
  readonly migrations: Readonly<Record<number, ThemeMigration>>;
  /** The theme's schemas as data (storefront §2), extracted at build time. */
  readonly manifest: ThemeManifest;
  /** The whole stylesheet: the theme's styles, then each section's, in the order declared. */
  readonly styles: string;
  /** The message catalogs by language; empty for a theme without text. */
  readonly locales: Readonly<Record<string, MessageTree>>;
  readonly defaultLocale: string;
}

/** A theme whose definitions are inconsistent: each problem names where. */
export class ThemeDefinitionError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      `The theme definition is invalid:\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
    );
    this.name = 'ThemeDefinitionError';
    this.problems = problems;
  }
}

/**
 * Declares a theme. Its definitions are checked at once: unique types, valid defaults and
 * presets, consistent limits, and catalogs with the same keys in every language.
 *
 * @throws {ThemeDefinitionError} listing every problem.
 */
export function defineTheme<const S extends SettingsSchema = NoSettings>(
  definition: ThemeInput<S>,
): ThemeDefinition<S> {
  const manifest = buildManifest(definition);
  const defaultLocale = definition.defaultLocale ?? 'en';
  const locales = definition.locales ?? {};
  const problems = [
    ...(manifest.ok ? [] : manifest.error),
    ...(definition.locales === undefined ? [] : checkCatalogs(locales, defaultLocale)),
  ];
  if (!manifest.ok || problems.length > 0) throw new ThemeDefinitionError(problems);
  const styles = [definition.styles, ...definition.sections.map((section) => section.styles)]
    .filter((part) => part !== undefined && part.trim() !== '')
    .join('\n');
  return Object.freeze({
    kind: 'theme' as const,
    name: definition.name,
    version: definition.version,
    settings: definition.settings ?? ({} as S),
    sections: Object.freeze(
      Object.fromEntries(definition.sections.map((section) => [section.type, section])),
    ),
    migrations: Object.freeze({ ...definition.migrations }),
    manifest: manifest.value,
    styles,
    locales: Object.freeze({ ...locales }),
    defaultLocale,
  });
}
