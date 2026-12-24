// The reference theme (storefront §3, §14; P3-WP5): global settings for colors, type and layout
// with two style presets, color schemes sections choose from, the layout sections of the header
// and footer groups, the home page's sections, and the sections of every template a store renders.
// Changes are additive within a major version (storefront §13): 1.0.0's settings and sections are
// all still here. Text and headings take fonts from the curated catalog (1.4.0).
// The cart has a page, a drawer and a count in the header (1.5.0).
// The header links to the shopper's account where the store offers one (1.6.0). The cart says when
// the prices include tax (1.7.0). A product form sent before the page's script runs names
// what was picked (1.7.1). The cart takes a discount code (1.8.0)
// and leads to the checkout (1.9.0). Sections mark where their settings show for the editor, and
// colors name those they are read on (1.11.0).
import { defineTheme, s } from '@sb/theme-sdk';

import { announcementBar } from './sections/announcement-bar.tsx';
import { collectionBanner } from './sections/collection-banner.tsx';
import { collectionGrid } from './sections/collection-grid.tsx';
import { collectionList } from './sections/collection-list.tsx';
import { collectionProducts } from './sections/collection-products.tsx';
import { featuredCollection } from './sections/featured-collection.tsx';
import { footer } from './sections/footer.tsx';
import { header } from './sections/header.tsx';
import { hero } from './sections/hero.tsx';
import { imageWithText } from './sections/image-with-text.tsx';
import { mainCart } from './sections/main-cart.tsx';
import { mainPage } from './sections/main-page.tsx';
import { mainSearch } from './sections/main-search.tsx';
import { multiColumn } from './sections/multi-column.tsx';
import { notFound } from './sections/not-found.tsx';
import { productMain } from './sections/product-main.tsx';
import { productRecommendations } from './sections/product-recommendations.tsx';
import { richText } from './sections/rich-text.tsx';
import { COLOR_SCHEMES } from './settings.ts';
import { baseStyles } from './styles/base.ts';
import { LOCALES } from './text.ts';

export const theme = defineTheme({
  name: 'base',
  version: '1.11.0',
  settings: {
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
  },
  // Each meets WCAG AA contrast in every color scheme (src/theme.test.tsx).
  stylePresets: [
    { name: 'stylePresets.classic', settings: {} },
    {
      name: 'stylePresets.midnight',
      settings: {
        colorBackground: '#0f172a',
        colorSurface: '#1e293b',
        colorText: '#f1f5f9',
        colorAccent: '#fbbf24',
        colorAccentText: '#0f172a',
        headingWeight: '600',
        radius: 12,
        fontBody: 'inter',
        fontHeading: 'fraunces',
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles: baseStyles,
  sections: [
    announcementBar,
    header,
    footer,
    hero,
    featuredCollection,
    collectionList,
    imageWithText,
    richText,
    multiColumn,
    productMain,
    productRecommendations,
    collectionBanner,
    collectionProducts,
    collectionGrid,
    mainSearch,
    mainPage,
    mainCart,
    notFound,
  ],
});
