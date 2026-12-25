// Presets as the editor uses them (THM-004, THM-013; P5.5.2): the text of a section's preset in the
// merchant's language, and what a style preset changes of the settings a store has.
import type { JsonPatch } from '@sb/core';

import type { SettingDescriptor } from '../settings.ts';
import { pointer } from './validate.ts';

type Settings = Readonly<Record<string, unknown>>;
type Schema = Readonly<Record<string, { readonly kind: SettingDescriptor['kind'] }>>;

interface PresetsManifest {
  readonly sections: Readonly<
    Record<
      string,
      {
        readonly settings: Schema;
        readonly presets: readonly {
          readonly name: string;
          readonly settings: Settings;
          readonly blocks: readonly { readonly type: string; readonly settings: Settings }[];
        }[];
      }
    >
  >;
  readonly blocks: Readonly<Record<string, { readonly settings: Schema }>>;
}

/** A dotted path into the theme's text, such as `placeholders.heading`. */
const TEXT_KEY = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+$/;

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * The manifest with its presets' text in one language. A text setting of a preset may be a key of
 * the theme's text, as labels are, so that what a merchant adds begins with words they can read;
 * `textOf` answers `null` for what is no key, which stays as it is.
 */
export function translatePresets<M extends PresetsManifest>(
  manifest: M,
  textOf: (key: string) => string | null,
): M {
  const translated = (schema: Schema | undefined, settings: Settings): Settings =>
    Object.fromEntries(
      Object.entries(settings).map(([key, value]) => {
        const kind = schema?.[key]?.kind;
        const holdsText = kind === 'text' || kind === 'textarea' || kind === 'richtext';
        if (!holdsText || typeof value !== 'string' || !TEXT_KEY.test(value)) return [key, value];
        const text = textOf(value);
        if (text === null) return [key, value];
        return [key, kind === 'richtext' ? `<p>${escapeHtml(text)}</p>` : text];
      }),
    );
  const sections = Object.fromEntries(
    Object.entries(manifest.sections).map(([type, section]) => [
      type,
      {
        ...section,
        presets: section.presets.map((preset) => ({
          ...preset,
          settings: translated(section.settings, preset.settings),
          blocks: preset.blocks.map((block) => ({
            ...block,
            settings: translated(manifest.blocks[block.type]?.settings, block.settings),
          })),
        })),
      },
    ]),
  );
  return { ...manifest, sections };
}

/** Settings that make a look. The others hold the store's own content, which no preset replaces. */
const STYLE_KINDS: ReadonlySet<SettingDescriptor['kind']> = new Set<SettingDescriptor['kind']>([
  'number',
  'range',
  'checkbox',
  'select',
  'segmented',
  'color',
  'color_scheme',
  'font',
  'alignment',
  'spacing',
]);

/** The settings of a store that takes a style preset: its look whole, the store's content kept. */
export function withStylePreset(schema: Schema, stored: Settings, preset: Settings): Settings {
  const content = Object.entries(stored).filter(([key]) => {
    const kind = schema[key]?.kind;
    return kind === undefined || !STYLE_KINDS.has(kind);
  });
  return { ...Object.fromEntries(content), ...preset };
}

/** The change that applies a style preset (`withStylePreset`), or `null` when it is applied. */
export function stylePresetPatch(
  schema: Schema,
  stored: Settings,
  preset: Settings,
): JsonPatch | null {
  const next = withStylePreset(schema, stored, preset);
  const removed = Object.keys(stored)
    .filter((key) => !Object.hasOwn(next, key))
    .map((key) => ({ op: 'remove' as const, path: pointer(key) }));
  const set = Object.entries(next)
    .filter(([key, value]) => JSON.stringify(stored[key]) !== JSON.stringify(value))
    .map(([key, value]) => ({ op: 'add' as const, path: pointer(key), value }));
  const patch = [...removed, ...set];
  return patch.length === 0 ? null : patch;
}

/** A style preset's part of an address: the last word of its name, `default` for none. */
export function presetSlug(name: string): string {
  return (name.split('.').at(-1) ?? name).toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
}

/** The pages of a theme's demo (THM-001; P5.8.4), in the order they are offered. */
export const THEME_DEMO_TEMPLATES = ['index', 'collection', 'product'] as const;

export type ThemeDemoTemplate = (typeof THEME_DEMO_TEMPLATES)[number];
