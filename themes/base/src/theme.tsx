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
// colors name those they are read on (1.11.0). The logo, favicon, social image and links, buttons
// and custom CSS are global settings, and sections come with more presets (1.12.0). Blogs and articles have their pages, and
// there are sections for testimonials, questions, video, pictures, logos, a countdown, one product,
// articles, a contact form, the newsletter and a map (1.12.0).
import { defineTheme } from '@sb/theme-sdk';

import { settings } from './global-settings.ts';
import { header } from './sections/header.tsx';
import { COLOR_SCHEMES } from './settings.ts';
import { sharedSections } from './shared-sections.ts';
import { baseStyles } from './styles/base.ts';
import { LOCALES } from './text.ts';

export const theme = defineTheme({
  name: 'base',
  version: '1.12.0',
  settings,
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
    {
      name: 'stylePresets.sand',
      settings: {
        colorBackground: '#fffbf5',
        colorSurface: '#f3e9dc',
        colorText: '#3b2f2a',
        colorAccent: '#9a3412',
        colorAccentText: '#ffffff',
        headingWeight: '400',
        radius: 0,
        buttonCase: 'uppercase',
        fontHeading: 'playfair-display',
        fontBody: 'source-serif-4',
      },
    },
    {
      name: 'stylePresets.forest',
      settings: {
        colorBackground: '#f7faf5',
        colorSurface: '#e3ecdc',
        colorText: '#1c2b1f',
        colorAccent: '#256d3f',
        colorAccentText: '#ffffff',
        radius: 16,
        buttonRadius: 40,
        fontBody: 'inter',
        fontHeading: 'inter',
      },
    },
    {
      name: 'stylePresets.studio',
      settings: {
        colorBackground: '#ffffff',
        colorSurface: '#f4f4f5',
        colorText: '#09090b',
        colorAccent: '#18181b',
        colorAccentText: '#ffffff',
        headingScale: 1.35,
        radius: 2,
        sectionSpacing: 72,
        fontBody: 'inter',
        fontHeading: 'inter',
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles: baseStyles,
  sections: [header, ...sharedSections],
});
