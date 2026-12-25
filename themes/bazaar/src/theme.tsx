// Bazaar (P5.8.2): for stores with many products, such as groceries, electronics or tools. Search is
// always open, categories and offers come first, and product lists are dense, with a frame around
// each product.
import { baseStyles, COLOR_SCHEMES, settingsWith, sharedSections } from '@sb/theme-base/kit';
import { css, defineTheme } from '@sb/theme-sdk';

import { categoryStrip } from './sections/category-strip.tsx';
import { header } from './sections/header.tsx';
import { promoGrid } from './sections/promo-grid.tsx';
import { serviceBar } from './sections/service-bar.tsx';
import { LOCALES } from './text.ts';

const styles = css`
  ${baseStyles}
  .grid {
    gap: 0.75rem;
  }
  .card {
    block-size: 100%;
    gap: 0.5rem;
    padding: 0.75rem;
    border: 1px solid color-mix(in srgb, var(--c-fg) 18%, var(--c-bg));
    border-radius: var(--radius);
    background-color: var(--c-bg);
  }
  .card:hover {
    border-color: var(--c-border);
  }
  .card__title {
    font-size: 0.9375rem;
  }
  .card__meta .price {
    font-size: 1.125rem;
    font-weight: 700;
  }
`;

export const theme = defineTheme({
  name: 'bazaar',
  version: '1.1.0',
  settings: settingsWith({
    colorSurface: '#f2f5f9',
    colorText: '#17202a',
    colorAccent: '#9a3412',
    fontBody: 'rubik',
    fontHeading: 'rubik',
    headingScale: 1.2,
    pageWidth: 100,
    sectionSpacing: 32,
    radius: 8,
  }),
  // Each meets WCAG AA contrast in every color scheme (src/theme.test.tsx).
  stylePresets: [
    { name: 'stylePresets.market', settings: {} },
    {
      name: 'stylePresets.fresh',
      settings: {
        colorSurface: '#eef6ef',
        colorText: '#12261a',
        colorAccent: '#166534',
        radius: 16,
        buttonRadius: 40,
      },
    },
    {
      name: 'stylePresets.night',
      settings: {
        colorBackground: '#0d1117',
        colorSurface: '#161d27',
        colorText: '#e6edf3',
        colorAccent: '#58a6ff',
        colorAccentText: '#0d1117',
        radius: 4,
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles,
  sections: [header, categoryStrip, promoGrid, serviceBar, ...sharedSections],
});
