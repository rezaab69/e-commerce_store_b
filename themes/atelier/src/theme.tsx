// Atelier (P5.8.2): for a few things with a story, such as fashion, ceramics or jewelry. Serif
// headings, much space, tall pictures, and a centered header.
import { baseStyles, COLOR_SCHEMES, settingsWith, sharedSections } from '@sb/theme-base/kit';
import { css, defineTheme } from '@sb/theme-sdk';

import { header } from './sections/header.tsx';
import { lookbook } from './sections/lookbook.tsx';
import { splitHero } from './sections/split-hero.tsx';
import { statement } from './sections/statement.tsx';
import { LOCALES } from './text.ts';

const styles = css`
  ${baseStyles}

  .button {
    border-width: 1px;
    letter-spacing: 0.08em;
  }
  .section__header {
    justify-content: center;
    text-align: center;
  }
  .card .media {
    aspect-ratio: 4 / 5;
  }
  .card {
    text-align: center;
  }
  .card__title {
    font-family: var(--font-heading);
    font-size: 1.125rem;
    font-weight: var(--heading-weight);
  }
  .card__meta {
    justify-content: center;
  }
  .card__vendor {
    font-size: 0.75rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
`;

export const theme = defineTheme({
  name: 'atelier',
  version: '1.1.0',
  settings: settingsWith({
    colorBackground: '#fdfcfa',
    colorSurface: '#f1ece4',
    colorText: '#1f1b16',
    colorAccent: '#1f1b16',
    colorAccentText: '#fdfcfa',
    fontBody: 'dm-sans',
    fontHeading: 'playfair-display',
    headingWeight: '400',
    headingScale: 1.3,
    pageWidth: 90,
    sectionSpacing: 88,
    radius: 0,
    buttonCase: 'uppercase',
    buttonWeight: '400',
  }),
  // Each meets WCAG AA contrast in every color scheme (src/theme.test.tsx).
  stylePresets: [
    {
      name: 'stylePresets.ivory',
      settings: {},
    },
    {
      name: 'stylePresets.ink',
      settings: {
        colorBackground: '#141210',
        colorSurface: '#221e1a',
        colorText: '#f4efe8',
        colorAccent: '#d9b98a',
        colorAccentText: '#141210',
      },
    },
    {
      name: 'stylePresets.rose',
      settings: {
        colorBackground: '#fdf6f4',
        colorSurface: '#f6e3de',
        colorText: '#3a1f22',
        colorAccent: '#8c2f39',
        colorAccentText: '#ffffff',
        fontHeading: 'fraunces',
        radius: 8,
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles,
  sections: [header, splitHero, lookbook, statement, ...sharedSections],
});
