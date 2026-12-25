// The theme's global settings (THM-004), apart from the theme so that a section can name their type
// where it shows one of them (`themeSettings<typeof settings>()`). `logo`, `favicon`, `socialImage`,
// `colorAccent`, `colorAccentText` and `customCss` are keys the platform reads of every theme
// (storefront §4).
import { s } from '@sb/theme-sdk';

export const settings = {
  // The header's own logo comes first (1.12.0).
  logo: s.image({ label: 'settings.logo', info: 'settings.logoInfo', group: 'brand' }),
  favicon: s.image({ label: 'settings.favicon', info: 'settings.faviconInfo', group: 'brand' }),
  socialImage: s.image({
    label: 'settings.socialImage',
    info: 'settings.socialImageInfo',
    group: 'brand',
  }),
  colorBackground: s.color({
    label: 'settings.colorBackground',
    group: 'colors',
    default: '#ffffff',
  }),
  colorSurface: s.color({ label: 'settings.colorSurface', group: 'colors', default: '#f3f4f6' }),
  colorText: s.color({
    label: 'settings.colorText',
    group: 'colors',
    default: '#111827',
    contrastWith: ['colorBackground', 'colorSurface'],
  }),
  colorAccent: s.color({ label: 'settings.colorAccent', group: 'colors', default: '#1d4ed8' }),
  colorAccentText: s.color({
    label: 'settings.colorAccentText',
    group: 'colors',
    default: '#ffffff',
    contrastWith: ['colorAccent'],
  }),
  // From the curated catalog (1.4.0); the system's own fonts download nothing.
  fontBody: s.font({ label: 'settings.fontBody', group: 'typography', default: 'system-sans' }),
  fontHeading: s.font({
    label: 'settings.fontHeading',
    group: 'typography',
    default: 'system-sans',
  }),
  fontScale: s.range({
    label: 'settings.fontScale',
    group: 'typography',
    min: 90,
    max: 125,
    step: 5,
    unit: '%',
    default: 100,
  }),
  headingScale: s.range({
    label: 'settings.headingScale',
    group: 'typography',
    min: 1.1,
    max: 1.4,
    step: 0.05,
    default: 1.25,
  }),
  headingWeight: s.select({
    label: 'settings.headingWeight',
    group: 'typography',
    options: [
      { value: '400', label: 'settings.headingWeights.regular' },
      { value: '600', label: 'settings.headingWeights.semibold' },
      { value: '700', label: 'settings.headingWeights.bold' },
    ],
    default: '700',
  }),
  pageWidth: s.range({
    label: 'settings.pageWidth',
    group: 'layout',
    min: 60,
    max: 120,
    step: 10,
    unit: 'rem',
    default: 80,
  }),
  sectionSpacing: s.range({
    label: 'settings.sectionSpacing',
    group: 'layout',
    min: 16,
    max: 96,
    step: 8,
    unit: 'px',
    default: 56,
  }),
  radius: s.range({
    label: 'settings.radius',
    group: 'layout',
    min: 0,
    max: 24,
    step: 2,
    unit: 'px',
    default: 6,
  }),

  buttonRadius: s.number({
    label: 'settings.buttonRadius',
    info: 'settings.buttonRadiusInfo',
    group: 'buttons',
    min: 0,
    max: 40,
    step: 1,
  }),
  buttonWeight: s.select({
    label: 'settings.buttonWeight',
    group: 'buttons',
    options: [
      { value: '400', label: 'settings.headingWeights.regular' },
      { value: '600', label: 'settings.headingWeights.semibold' },
      { value: '700', label: 'settings.headingWeights.bold' },
    ],
    default: '600',
  }),
  buttonCase: s.segmented({
    label: 'settings.buttonCase',
    group: 'buttons',
    options: [
      { value: 'none', label: 'settings.buttonCases.none' },
      { value: 'uppercase', label: 'settings.buttonCases.uppercase' },
    ],
    default: 'none',
  }),
  socialInstagram: s.link({ label: 'settings.socialInstagram', group: 'social' }),
  socialFacebook: s.link({ label: 'settings.socialFacebook', group: 'social' }),
  socialTiktok: s.link({ label: 'settings.socialTiktok', group: 'social' }),
  socialYoutube: s.link({ label: 'settings.socialYoutube', group: 'social' }),
  socialX: s.link({ label: 'settings.socialX', group: 'social' }),
  socialTelegram: s.link({ label: 'settings.socialTelegram', group: 'social' }),
  socialWhatsapp: s.link({ label: 'settings.socialWhatsapp', group: 'social' }),
  socialPinterest: s.link({ label: 'settings.socialPinterest', group: 'social' }),
  customCss: s.css({
    label: 'settings.customCss',
    info: 'settings.customCssInfo',
    group: 'advanced',
  }),
};
