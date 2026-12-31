// The types of theme, section and block definitions (storefront §3): what a theme declares, and
// what its components and loaders receive, typed from the declaration.
import type { ReactNode } from 'react';

import type { StorefrontClient } from './data/client.ts';
import type { SectionCategory, TemplateKey } from './document/template.ts';
import type { ResolvedSettings, SettingsSchema, StoredSettings } from './settings.ts';
import type { MessageTree } from './text.ts';

/** The settings of a definition that declares none: deliberately an empty object type. */
// eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- see above
export type NoSettings = Readonly<Record<never, never>>;

/** The editor's handles on a block's element (storefront §3.2): spread them on its root. */
export interface BlockAttributes {
  readonly 'data-sb-block-id': string;
  readonly 'data-sb-block-type': string;
}

export interface BlockDefinition<
  T extends string = string,
  S extends SettingsSchema = SettingsSchema,
> {
  readonly kind: 'block';
  readonly type: T;
  /** A translation key of the theme's editor catalog, or text. */
  readonly name: string;
  readonly settings: S;
  /** At most this many of the block in one section. */
  readonly limit?: number;
}

/** A block as a section's component receives it. */
export type BlockInstance<B> =
  B extends BlockDefinition<infer T, infer S>
    ? {
        readonly id: string;
        readonly type: T;
        readonly settings: ResolvedSettings<S>;
        readonly attributes: BlockAttributes;
      }
    : never;

/** A block as its section's loader receives it: a loader renders nothing. */
export type LoadedBlock<B> = B extends unknown ? Omit<BlockInstance<B>, 'attributes'> : never;

/** A block of a preset: its type, and overrides of its defaults. */
export type PresetBlock<B> =
  B extends BlockDefinition<infer T, infer S>
    ? { readonly type: T; readonly settings?: StoredSettings<S> }
    : never;

/**
 * A starting configuration the editor offers when a section is added. Its text may be keys of the
 * theme's text, which the editor writes out in the merchant's language (`translatePresets`).
 */
export interface SectionPreset<S extends SettingsSchema, B> {
  readonly name: string;
  readonly settings?: StoredSettings<S>;
  readonly blocks?: readonly PresetBlock<B>[];
}

/** The resource a route shows, as the runtime found it. */
export interface RouteResource {
  readonly type: 'product' | 'collection' | 'page' | 'blog' | 'article' | 'policy';
  readonly id: string;
  readonly handle: string;
  /** Of an article: its blog. */
  readonly blog?: { readonly id: string; readonly handle: string };
}

/**
 * Where a section is rendered. A loader depends on this and its settings only, never on cookies or
 * headers, so the page stays the same for every visitor and can be cached (storefront §7).
 */
export interface RouteContext {
  readonly templateKey: TemplateKey;
  readonly path: string;
  readonly resource: RouteResource | null;
  /**
   * The query of routes that read one (search, filtered collections), the first value of each
   * parameter; empty elsewhere.
   */
  readonly searchParams: Readonly<Record<string, string>>;
  /** The same query with every value of each parameter, as `vendor=a&vendor=b` repeats one. */
  readonly query: Readonly<Record<string, readonly string[]>>;
}

export interface LoaderArgs<S extends SettingsSchema, B = never> {
  readonly settings: ResolvedSettings<S>;
  /** The section's blocks in order, without the hidden ones, for what they name (P5-WP10). */
  readonly blocks: readonly LoadedBlock<B>[];
  readonly storefront: StorefrontClient;
  readonly route: RouteContext;
  /** Aborted when the loader's time budget runs out (storefront §7). */
  readonly signal: AbortSignal;
}

/** Runs on the server and returns the data the section needs (storefront §3.1, §7). */
export type Loader<S extends SettingsSchema, D, B = never> = (args: LoaderArgs<S, B>) => Promise<D>;

export interface SectionProps<S extends SettingsSchema, B, D> {
  readonly section: { readonly id: string; readonly type: string };
  /** Where the section is rendered: the header group knows it is on the home page, say. */
  readonly route: RouteContext;
  readonly settings: ResolvedSettings<S>;
  /** The section's blocks in order, without the hidden ones. */
  readonly blocks: readonly BlockInstance<B>[];
  /**
   * The loader's data; `null` when the section has no loader, or when the loader failed or ran
   * out of time, in which case the section renders its empty state (storefront §14, Resilience).
   */
  readonly data: D | null;
}

/** A server component by default: it may be asynchronous. */
export type SectionComponent<S extends SettingsSchema, B, D> = (
  props: SectionProps<S, B, D>,
) => ReactNode | Promise<ReactNode>;

/** What every section definition has, whatever its settings, blocks and data. */
export interface AnySectionDefinition {
  readonly kind: 'section';
  readonly type: string;
  readonly name: string;
  readonly category?: SectionCategory;
  readonly settings: SettingsSchema;
  readonly blocks: readonly BlockDefinition[];
  readonly maxBlocks?: number;
  readonly maxPerTemplate?: number;
  readonly templates?: readonly string[];
  readonly presets: readonly { readonly name: string }[];
  readonly loader?: (args: never) => Promise<unknown>;
  readonly Component: (props: never) => ReactNode | Promise<ReactNode>;
  /** The section's CSS (`css`), part of the theme's stylesheet. */
  readonly styles?: string;
}

export interface SectionDefinition<
  T extends string,
  S extends SettingsSchema,
  B extends readonly BlockDefinition[],
  D,
> extends AnySectionDefinition {
  readonly type: T;
  readonly settings: S;
  readonly blocks: B;
  readonly presets: readonly SectionPreset<S, B[number]>[];
  readonly loader?: Loader<S, D, B[number]>;
  readonly Component: SectionComponent<S, B[number], D>;
}

export interface SectionInput<
  T extends string,
  S extends SettingsSchema,
  B extends readonly BlockDefinition[],
  D,
> {
  /** Unique in the theme: lowercase words joined by hyphens. */
  readonly type: T;
  /** A translation key of the theme's editor catalog, or text. */
  readonly name: string;
  /** Where the editor's catalog of sections offers it. */
  readonly category?: SectionCategory;
  readonly settings?: S;
  /** The blocks the section accepts. */
  readonly blocks?: B;
  /** At most this many blocks, below the platform's limit per section (NFR-SCAL-06). */
  readonly maxBlocks?: number;
  /** At most this many of the section in one template. */
  readonly maxPerTemplate?: number;
  /**
   * Where the section may be added: template types (`product`) or section groups
   * (`group.header`). Without it, every template but no group.
   */
  readonly templates?: readonly string[];
  readonly presets?: readonly SectionPreset<S, B[number]>[];
  /** Declared before `Component`, so that the component's `data` is typed from it. */
  readonly loader?: Loader<S, D, B[number]>;
  readonly Component: SectionComponent<S, B[number], D>;
  /** The section's CSS, written with `css`: the runtime puts it in the theme's stylesheet. */
  readonly styles?: string;
}

/** A store's design data of one major version of a theme, as a migration receives it. */
export interface ThemeInstanceData {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly templates: Readonly<Record<string, unknown>>;
}

/** Converts a store's settings and templates from the previous major version (storefront §13). */
export type ThemeMigration = (instance: ThemeInstanceData) => ThemeInstanceData;

export interface ThemeInput<S extends SettingsSchema> {
  /** Lowercase words joined by hyphens, such as `base`. */
  readonly name: string;
  /** Semantic version: a new major is opt-in and needs a migration (storefront §13). */
  readonly version: string;
  /** Global settings: colors, typography, layout, logo and the like (THM-004). */
  readonly settings?: S;
  /** Complete looks applied in one step (THM-004): overrides of the global settings. */
  readonly stylePresets?: readonly {
    readonly name: string;
    readonly settings: StoredSettings<S>;
  }[];
  /** The color schemes `color_scheme` settings choose from. */
  readonly colorSchemes?: readonly string[];
  readonly sections: readonly AnySectionDefinition[];
  /** The theme's CSS before its sections' (`css`): tokens, base elements, shared components. */
  readonly styles?: string;
  /**
   * The theme's text: one ICU catalog per language (`en`, `de`, ...), each with the same keys.
   * The editor's labels and the shoppers' text live in them.
   */
  readonly locales?: Readonly<Record<string, MessageTree>>;
  /** The language whose catalog is the source and the fallback; `en` unless declared. */
  readonly defaultLocale?: string;
  /** By the major version they convert to: `{ 2: fromOneToTwo }`. */
  readonly migrations?: Readonly<Record<number, ThemeMigration>>;
}
