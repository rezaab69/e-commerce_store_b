// Settings several sections share, declared once so they read the same everywhere.
import { type ChoiceDescriptor, s, type Setting, type TokenDescriptor } from '@sb/theme-sdk';

/** The theme's color schemes (`colorSchemes` in theme.tsx), which styles/base.ts maps. */
export const COLOR_SCHEMES = ['default', 'surface', 'inverse', 'accent'] as const;

/** A section's color scheme, `initial` until the merchant picks another. */
export function colorScheme(
  initial: (typeof COLOR_SCHEMES)[number] = 'default',
): Setting<TokenDescriptor, string> {
  return s.colorScheme({ label: 'settings.colorScheme', default: initial });
}

/** How many columns a grid has on wide screens; it has two on narrow ones. */
export function columns(
  initial: '2' | '3' | '4' = '4',
): Setting<ChoiceDescriptor, '2' | '3' | '4'> {
  return s.select({ label: 'settings.columns', options: ['2', '3', '4'], default: initial });
}
