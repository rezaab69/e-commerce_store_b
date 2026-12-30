// What a merchant changes for the whole store. The platform reads `logo`, `favicon`, `socialImage`,
// `colorAccent`, `colorAccentText` and `customCss` of every theme: keep those names.
import { s } from '@sb/theme-sdk';

/** Pairs of colors that a section can be shown in; src/styles.ts gives them their colors. */
export const COLOR_SCHEMES = ['default', 'surface', 'inverse', 'accent'] as const;

export const settings = {
  logo: s.image({ label: 'settings.logo', group: 'brand' }),
  favicon: s.image({ label: 'settings.favicon', group: 'brand' }),
  socialImage: s.image({ label: 'settings.socialImage', group: 'brand' }),
  colorBackground: s.color({
    label: 'settings.colorBackground',
    group: 'colors',
    default: '#ffffff',
  }),
  colorSurface: s.color({ label: 'settings.colorSurface', group: 'colors', default: '#f4f4f5' }),
  colorText: s.color({
    label: 'settings.colorText',
    group: 'colors',
    default: '#18181b',
    contrastWith: ['colorBackground', 'colorSurface'],
  }),
  colorAccent: s.color({ label: 'settings.colorAccent', group: 'colors', default: '#115e59' }),
  colorAccentText: s.color({
    label: 'settings.colorAccentText',
    group: 'colors',
    default: '#ffffff',
    contrastWith: ['colorAccent'],
  }),
  fontBody: s.font({ label: 'settings.fontBody', group: 'typography', default: 'system-sans' }),
  pageWidth: s.range({
    label: 'settings.pageWidth',
    group: 'layout',
    min: 60,
    max: 120,
    step: 10,
    unit: 'rem',
    default: 80,
  }),
  customCss: s.css({ label: 'settings.customCss', group: 'advanced' }),
};
