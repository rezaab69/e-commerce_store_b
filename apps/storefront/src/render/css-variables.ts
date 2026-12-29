// The theme's global settings as CSS custom properties (storefront §6 step 7; P3.4.4): the layout
// puts them on the document's root, and the theme's styles read them.
import type { FontScript } from '@sb/contracts';
import type { SettingsManifest } from '@sb/theme-sdk/document';

import { fontStack } from '../fonts/faces.ts';
import { styleVariables, variableName } from '@sb/theme-sdk/runtime';

/** The custom properties of the resolved global settings, by name, for a store in `script`. */
export function cssVariables(
  schema: SettingsManifest,
  settings: Readonly<Record<string, unknown>>,
  script: FontScript,
): Readonly<Record<string, string>> {
  const variables = styleVariables(schema, settings);
  for (const [key, descriptor] of Object.entries(schema)) {
    if (descriptor.kind !== 'font') continue;
    // A font of the curated catalog, with the font for the store's script it lacks (P3.8.5).
    const stack = fontStack(settings[key], script);
    if (stack !== null) variables[variableName(key)] = stack;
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
