// The theme's global settings as CSS custom properties (storefront §6 step 7; P3.4.4): the layout
// puts them on the document's root, and the theme's styles read them. A setting `colorBackground`
// becomes `--sb-color-background`; a range keeps its unit (`--sb-page-width: 80rem`). Only values
// that are safe in a declaration are emitted, whatever the stored data holds.
import type { FontScript } from '@sb/contracts';
import type { SettingsManifest } from '@sb/theme-sdk/document';

import { fontStack } from '../fonts/faces.ts';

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

function valueOf(
  descriptor: SettingsManifest[string],
  value: unknown,
  script: FontScript,
): string | null {
  switch (descriptor.kind) {
    case 'color':
      return typeof value === 'string' && HEX_COLOR.test(value) ? value : null;
    case 'number':
    case 'range': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      const unit = 'unit' in descriptor ? descriptor.unit : undefined;
      return unit !== undefined && UNITS.has(unit) ? `${String(value)}${unit}` : String(value);
    }
    case 'font':
      // A font of the curated catalog, with the font for the store's script it lacks (P3.8.5).
      return fontStack(value, script);
    case 'select':
    case 'segmented':
    case 'alignment':
    case 'spacing':
    case 'color_scheme':
      return typeof value === 'string' && TOKEN.test(value) ? value : null;
    case 'checkbox':
      return typeof value === 'boolean' ? (value ? '1' : '0') : null;
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'html':
    case 'image':
    case 'video_url':
    case 'link':
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
    case 'menu':
    case 'product_list':
    case 'collection_list':
      // Content, not style.
      return null;
  }
}

/** The custom properties of the resolved global settings, by name, for a store in `script`. */
export function cssVariables(
  schema: SettingsManifest,
  settings: Readonly<Record<string, unknown>>,
  script: FontScript,
): Readonly<Record<string, string>> {
  const variables: Record<string, string> = {};
  for (const [key, descriptor] of Object.entries(schema)) {
    const value = valueOf(descriptor, settings[key], script);
    if (value !== null) variables[variableName(key)] = value;
  }
  return variables;
}

/** The values of the global settings that choose a font. */
export function fontSettings(
  schema: SettingsManifest,
  settings: Readonly<Record<string, unknown>>,
): unknown[] {
  return Object.entries(schema).flatMap(([key, descriptor]) =>
    descriptor.kind === 'font' ? [settings[key]] : [],
  );
}
