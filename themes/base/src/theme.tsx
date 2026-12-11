// The reference theme (storefront §3; P3-WP5 builds it out). P3-WP2 starts it with what every store
// needs from its first day: the header and footer groups, a rich-text section, and the global
// settings below. Changes to it are additive within a major version (storefront §13).
import { defineTheme, s } from '@sb/theme-sdk';

import { footer } from './sections/footer.tsx';
import { header } from './sections/header.tsx';
import { richText } from './sections/rich-text.tsx';

export const theme = defineTheme({
  name: 'base',
  version: '1.0.0',
  settings: {
    colorBackground: s.color({
      label: 'settings.colorBackground',
      group: 'colors',
      default: '#ffffff',
    }),
    colorText: s.color({ label: 'settings.colorText', group: 'colors', default: '#111827' }),
    colorAccent: s.color({ label: 'settings.colorAccent', group: 'colors', default: '#1d4ed8' }),
    pageWidth: s.range({
      label: 'settings.pageWidth',
      group: 'layout',
      min: 60,
      max: 120,
      step: 10,
      unit: 'rem',
      default: 80,
    }),
  },
  sections: [header, footer, richText],
});
