// The theme: its settings, its looks and its sections. `sb-theme manifest` writes manifest.json from
// it, which is what the editor reads.
import { defineTheme } from '@sb/theme-sdk';

import { collectionList, collectionMain, featuredCollection } from './sections/collection.tsx';
import { articleMain, blogMain, pageMain } from './sections/content.tsx';
import { footer } from './sections/footer.tsx';
import { header } from './sections/header.tsx';
import { hero } from './sections/hero.tsx';
import { cartMain, notFoundMain, passwordMain } from './sections/pages.tsx';
import { productMain } from './sections/product.tsx';
import { searchMain } from './sections/search.tsx';
import { COLOR_SCHEMES, settings } from './settings.ts';
import { styles } from './styles.ts';
import { LOCALES } from './text.ts';

export const theme = defineTheme({
  name: 'starter',
  version: '1.0.0',
  settings,
  // Complete looks. Text needs a contrast of 4.5:1 in every color scheme.
  stylePresets: [
    { name: 'stylePresets.plain', settings: {} },
    {
      name: 'stylePresets.night',
      settings: {
        colorBackground: '#18181b',
        colorSurface: '#27272a',
        colorText: '#fafafa',
        colorAccent: '#fcd34d',
        colorAccentText: '#18181b',
      },
    },
    {
      name: 'stylePresets.paper',
      settings: {
        colorBackground: '#fffdf7',
        colorSurface: '#f1ece0',
        colorText: '#2b2622',
        colorAccent: '#9f1239',
        fontBody: 'source-serif-4',
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles,
  sections: [
    ...[header, footer, hero, featuredCollection, collectionMain, collectionList, productMain],
    ...[searchMain, pageMain, blogMain, articleMain, cartMain, passwordMain, notFoundMain],
  ],
});
