// The theme's global settings as CSS custom properties, but for its fonts: for the pages'
// `css-variables.ts`, and for the editor's bridge, which shows a new color or size in the browser
// at once (P5.3.3). A setting `colorBackground` becomes `--sb-color-background`; a range keeps its
// unit (`--sb-page-width: 80rem`). Only values that are safe in a declaration are emitted, whatever
// the data holds.
import type { SettingsManifest } from '../document/manifest.ts';

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const UNITS: ReadonlySet<string> = new Set([
  'px',
  'rem',
  'em',
  '%',
  'ch',
  'vw',
  'vh',
  's',
  'ms',
  'deg',
]);

/** `colorBackground` → `--sb-color-background`. */
export function variableName(key: string): `--sb-${string}` {
  return `--sb-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** A setting's value in a declaration; `null` for none, `undefined` for content, never in one. */
export function styleValue(
  descriptor: SettingsManifest[string],
  value: unknown,
): string | null | undefined {
  switch (descriptor.kind) {
    case 'color':
      return typeof value === 'string' && HEX_COLOR.test(value) ? value : null;
    case 'number':
    case 'range': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      const unit = 'unit' in descriptor ? descriptor.unit : undefined;
      return unit !== undefined && UNITS.has(unit) ? `${String(value)}${unit}` : String(value);
    }
    case 'select':
    case 'segmented':
    case 'alignment':
    case 'spacing':
    case 'color_scheme':
      return typeof value === 'string' && TOKEN.test(value) ? value : null;
    case 'checkbox':
      return typeof value === 'boolean' ? (value ? '1' : '0') : null;
    case 'font':
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'html':
    case 'css':
    case 'date_time':
    case 'image':
    case 'video_url':
    case 'link':
    case 'app_block':
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
    case 'menu':
    case 'product_list':
    case 'collection_list':
      // Content, not style; a font needs its files too (`css-variables.ts`).
      return undefined;
  }
}

/** The custom properties of the settings given, by name; a setting without a value has none. */
export function styleVariables(
  schema: SettingsManifest,
  settings: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [key, descriptor] of Object.entries(schema)) {
    const value = styleValue(descriptor, settings[key]);
    if (typeof value === 'string') variables[variableName(key)] = value;
  }
  return variables;
}

/** The settings that are variables, for the browser to make them of new values itself. */
export function styleSettings(schema: SettingsManifest): SettingsManifest {
  return Object.fromEntries(
    Object.entries(schema).filter(([, descriptor]) => styleValue(descriptor, null) !== undefined),
  );
}
