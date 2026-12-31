// Boutique (P5-WP10): for women's clothing. Tall pictures, colors and sizes on every card, a size guide,
// outfits to shop from and a wish list, in quiet type that leaves the clothes to speak.
import { baseStyles, COLOR_SCHEMES, sharedSectionsWith } from '@sb/theme-base/kit';
import { css, defineTheme } from '@sb/theme-sdk';

import { PieceGrid } from './components/piece-card.tsx';
import { settings } from './global-settings.ts';
import { campaign } from './sections/campaign.tsx';
import { categoryMosaic } from './sections/category-mosaic.tsx';
import { editorial } from './sections/editorial.tsx';
import { header } from './sections/header.tsx';
import { productMain } from './sections/product-main.tsx';
import { productRail } from './sections/product-rail.tsx';
import { promises } from './sections/promises.tsx';
import { shopTheLook } from './sections/shop-the-look.tsx';
import { LOCALES } from './text.ts';

const styles = css`
  ${baseStyles}

  html {
    --track: 0.09em;
    --track-tight: -0.01em;
  }
  /* Space between the letters takes joined scripts apart. */
  html:is(:lang(fa), :lang(ar), :lang(ur), :lang(ckb)) {
    --track: 0em;
    --track-tight: 0em;
  }
  html,
  [data-scheme] {
    /* Lines that only divide, and text that stands back: still 4.5:1 against its background. */
    --c-line: color-mix(in srgb, var(--c-fg) 16%, var(--c-bg));
    --c-quiet: color-mix(in srgb, var(--c-fg) 78%, var(--c-bg));
  }
  @keyframes boutique-rise {
    from {
      opacity: 0;
      transform: translateY(0.75rem);
    }
  }
  @keyframes boutique-enter {
    from {
      transform: translateX(var(--from));
    }
  }

  h1,
  h2,
  h3 {
    text-wrap: balance;
  }
  /* The header's wrapper stays on the screen, a little below its top edge at first. */
  .skip-link {
    transform: translateY(-500%);
  }
  .kicker {
    margin: 0;
    font-size: 0.8125rem;
    letter-spacing: var(--track);
    text-transform: uppercase;
  }
  .button {
    min-block-size: 3rem;
    padding-inline: 2rem;
    border-width: 1px;
    font-size: 0.875rem;
    letter-spacing: var(--track);
    transition:
      background-color 0.2s ease,
      color 0.2s ease;
  }
  .button:not(:disabled):hover {
    background-color: transparent;
    color: var(--c-accent);
  }
  .button--secondary:not(:disabled):hover {
    background-color: var(--c-fg);
    color: var(--c-bg);
  }
  .quiet-link {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 2.75rem;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.4em;
  }
  .quiet-link:hover {
    text-decoration-thickness: 2px;
  }
  .text-button {
    min-block-size: 2.75rem;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.3em;
    cursor: pointer;
  }
  .field__label {
    font-size: 0.875rem;
    font-weight: 400;
  }
  .section__header {
    margin-block-end: 2rem;
  }
  .section__header > h2 {
    font-size: clamp(1.625rem, 1.3rem + 1.3vw, 2.375rem);
    letter-spacing: var(--track-tight);
  }

  .swatch {
    display: block;
    flex: none;
    inline-size: 1rem;
    block-size: 1rem;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--c-fg) 30%, transparent);
    border-radius: 50%;
    background-color: var(--swatch);
  }
  .swatch > img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .piece {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'picture' 'words';
    gap: 0.875rem;
  }
  .piece__media {
    grid-area: picture;
    aspect-ratio: 3 / 4;
  }
  .piece[data-shape='square'] .piece__media {
    aspect-ratio: 1;
  }
  .piece__words {
    grid-area: words;
    display: grid;
    gap: 0.25rem;
    align-content: start;
  }
  .piece .card__title {
    font-family: var(--font-body);
    font-size: 0.9375rem;
    font-weight: 400;
    line-height: 1.45;
  }
  .piece .card__vendor {
    font-size: 0.75rem;
    letter-spacing: var(--track);
    text-transform: uppercase;
  }
  .piece .rating {
    font-size: 0.8125rem;
  }
  .piece .stars {
    inline-size: 4.5rem;
    block-size: 0.9rem;
  }
  .price s {
    color: var(--c-quiet);
  }
  /* Two amounts with signs of their own keep their order in a line that runs from right to left. */
  .price > * {
    unicode-bidi: isolate;
  }
  .piece__colors {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    margin-block: 0.25rem 0;
    font-size: 0.8125rem;
  }
  .piece__second {
    position: absolute;
    inset: 0;
    opacity: 0;
    transition: opacity 0.45s ease;
  }
  .piece__top,
  .piece__buy {
    grid-area: picture;
    /* Over the link that fills the card; what is no button lets a press through to it. */
    z-index: 1;
    pointer-events: none;
  }
  .piece__top {
    display: flex;
    align-items: start;
    justify-content: space-between;
    align-self: start;
  }
  .piece__top > :only-child.wish {
    margin-inline-start: auto;
  }
  .piece__badge {
    margin: 0.625rem;
    padding-block: 0.1875rem;
    padding-inline: 0.625rem;
    background-color: var(--c-bg);
    color: var(--c-fg);
    font-size: 0.75rem;
    letter-spacing: var(--track);
    text-transform: uppercase;
  }
  .piece[data-sold-out] .piece__media > :first-child {
    opacity: 0.65;
  }
  .piece__buy {
    display: grid;
    align-self: end;
    justify-items: end;
    padding: 0.5rem;
  }
  .piece :is(.wish, .quick-add, .piece__add) {
    pointer-events: auto;
  }
  .piece__add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-inline-size: 2.75rem;
    min-block-size: 2.75rem;
    border-radius: var(--button-radius, var(--radius));
    background-color: var(--c-bg);
    color: var(--c-fg);
    font-size: 0.8125rem;
    letter-spacing: var(--track);
    text-decoration: none;
    text-transform: uppercase;
  }
  .piece__add .icon {
    inline-size: 1.25rem;
    block-size: 1.25rem;
  }
  /* A phone shows the plus alone; the link is named for who does not see it. */
  .piece__add > span {
    display: none;
  }
  /* One outline at a time: the card's for its link, a button's own for a button. */
  .card.piece:focus-within {
    outline: none;
  }
  .card.piece:has(.card__link:focus-visible) {
    outline: 2px solid var(--c-fg);
    outline-offset: 4px;
  }
  .piece:hover .card__link {
    text-decoration-thickness: 1px;
  }
  @media (hover: hover) and (min-width: 48em) {
    .piece:hover .piece__second {
      opacity: 1;
    }
    .piece__buy {
      justify-items: stretch;
    }
    .piece__buy .quick-add {
      display: grid;
    }
    .piece__add > span {
      display: inline;
    }
    .piece__add {
      opacity: 0;
      transform: translateY(0.375rem);
      transition:
        opacity 0.25s ease,
        transform 0.25s ease;
    }
    .piece:is(:hover, :focus-within) .piece__add {
      opacity: 1;
      transform: none;
    }
    .piece__add:hover {
      background-color: var(--c-accent);
      color: var(--c-on-accent);
    }
  }

  .wish[aria-pressed='true'] .icon {
    fill: currentColor;
  }
  .wish .icon {
    transition: transform 0.25s cubic-bezier(0.3, 1.8, 0.5, 1);
  }
  .wish:hover .icon,
  .wish[aria-pressed='true'] .icon {
    transform: scale(1.12);
  }
  /* On a picture of any color. */
  .piece .wish .icon {
    padding: 0.25rem;
    inline-size: 2rem;
    block-size: 2rem;
    border-radius: 50%;
    background-color: color-mix(in srgb, var(--c-bg) 88%, transparent);
    color: var(--c-fg);
  }

  .sheet {
    margin: 0;
    padding: 0;
    border: 0;
    max-inline-size: none;
    max-block-size: none;
    background-color: var(--c-bg);
    color: var(--c-fg);
    overscroll-behavior: contain;
    /* It lies over the page, not in what it stands in. */
    pointer-events: auto;
    font-size: 1rem;
    text-align: start;
  }
  .sheet::backdrop {
    background-color: rgb(24 14 16 / 0.45);
  }
  .sheet__panel {
    padding: 1.25rem;
  }
  .sheet__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-block-end: 1rem;
  }
  .sheet__header h2 {
    margin: 0;
  }
  .sheet__header .icon-button {
    margin-inline-end: -0.625rem;
  }
  .sheet[data-side='end'] {
    --from: 100%;
    inset-block: 0;
    inset-inline: auto 0;
    inline-size: min(26rem, 100vw);
    block-size: 100dvh;
  }
  [dir='rtl'] .sheet[data-side='end'] {
    --from: -100%;
  }
  .sheet[data-side='end'][open],
  .cart-drawer[open] {
    animation: boutique-enter 0.3s cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .cart-drawer {
    --from: 100%;
  }
  [dir='rtl'] .cart-drawer {
    --from: -100%;
  }
  .sheet[data-side='center'] {
    inset-block: auto 0;
    inset-inline: 0;
    inline-size: 100%;
    max-block-size: 90dvh;
    overflow-y: auto;
  }
  .sheet[data-side='center'] {
    border-start-start-radius: var(--radius);
    border-start-end-radius: var(--radius);
  }
  .sheet[data-side='center'][open] {
    animation: boutique-rise 0.3s ease-out;
  }
  @media (min-width: 48em) {
    .sheet[data-side='center'] {
      inset-block: 0;
      margin: auto;
      border-radius: var(--radius);
      inline-size: min(46rem, calc(100vw - 4rem));
      block-size: fit-content;
    }
    .sheet[data-side='center'] .sheet__panel {
      padding: 2rem;
    }
  }
  html:has(:is(.sheet, .look-zoom, .cart-drawer)[open]) {
    overflow: hidden;
  }

  .quick-add__sheet {
    display: grid;
    grid-template-columns: 6rem minmax(0, 1fr);
    gap: 1.25rem;
    align-items: start;
  }
  .quick-add__picture .media {
    aspect-ratio: 3 / 4;
  }
  .quick-add__side {
    display: contents;
  }
  .quick-add__side > :first-child {
    font-size: 1.25rem;
  }
  .quick-add__choices {
    grid-column: 1 / -1;
  }
  .quick-add__problem {
    margin: 0;
  }
  .quick-add__problem:empty {
    display: none;
  }
  @media (min-width: 48em) {
    .quick-add__sheet {
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
      gap: 2rem;
    }
    .quick-add__side {
      display: grid;
      gap: 1.25rem;
    }
  }

  .wishlist:focus {
    outline: none;
  }
  .wishlist__pieces {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .wishlist__piece {
    display: grid;
    grid-template-columns: 5rem minmax(0, 1fr) auto;
    gap: 1rem;
    align-items: center;
    padding-block: 1rem;
    border-block-end: 1px solid var(--c-line);
    font-size: 0.9375rem;
  }
  .wishlist__piece a {
    text-decoration: none;
  }
  .wishlist__piece a:hover {
    text-decoration: underline;
  }
  .wishlist__picture {
    display: block;
    aspect-ratio: 3 / 4;
    overflow: hidden;
    background-color: var(--c-subtle);
  }
  .wishlist__picture img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }
  .wishlist__note {
    margin-block: 1rem 0;
    color: var(--c-quiet);
    font-size: 0.875rem;
  }

  /* The shared sections, in this theme's voice. */
  .grid {
    gap: 2rem 0.75rem;
  }
  @media (min-width: 48em) {
    .grid {
      gap: 3rem 1.25rem;
    }
  }
  .card:not(.piece) .media {
    aspect-ratio: 4 / 5;
  }
  .card:not(.piece) .card__title {
    font-family: var(--font-heading);
    font-size: 1.25rem;
    font-weight: var(--heading-weight);
  }
  .cart-line {
    border-block-end-color: var(--c-line);
  }
  .review {
    border-color: var(--c-line);
  }
  .cart-line__media {
    aspect-ratio: 3 / 4;
  }
  .cart-line__title,
  .cart-line__total,
  .filters__legend,
  .filters__summary {
    font-weight: 400;
  }
  .footer__menu {
    gap: 0;
  }
  .footer a {
    text-decoration: none;
  }
  .footer a:hover {
    text-decoration: underline;
  }
  /* A menu alone is one line; beside columns of text it is a column. */
  .footer__inner > nav:only-child .footer__menu {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 2rem;
  }
  .footer__inner:has(> nav:only-child) + .footer__bottom {
    justify-content: center;
    margin-block-start: 1rem;
    color: var(--c-quiet);
  }
  /* The title of a collection, then its pieces: nothing in between that is taller than a hand. */
  .section:has(> .collection-banner) {
    padding-block: clamp(1.5rem, 4vw, 3rem);
  }
  .collection-banner:not([data-image]) {
    justify-items: center;
    text-align: center;
  }
  :has(> .section > .collection-banner:not([data-image])) + * > .section {
    padding-block-start: 0;
  }
  .collection-banner__text {
    max-inline-size: 40rem;
  }
  .collection-banner__media {
    max-block-size: 24rem;
  }
  .collection-banner__media > img {
    object-position: 50% 25%;
  }
  /* One line: how to sort, what to filter by, and the button that does both. */
  .filters {
    align-items: center;
    gap: 0.5rem 2rem;
    padding-block-end: 1rem;
    border-block-end: 1px solid var(--c-line);
  }
  .filters__panel:not([open]) {
    flex-basis: auto;
  }
  .filters__panel[open] {
    padding-block-end: 1rem;
  }
  /* Where a browser wraps what unfolds, the groups stand beside each other in that wrapper. */
  @supports selector(::details-content) {
    .filters__panel[open] {
      display: block;
    }
    .filters__panel[open]::details-content {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
      gap: 1.5rem 2rem;
      align-items: start;
      padding-block-start: 0.75rem;
    }
  }
  .filters > .button {
    min-block-size: 2.75rem;
  }
  .filters__legend {
    margin-block-end: 0.5rem;
    font-size: 0.8125rem;
    letter-spacing: var(--track);
    text-transform: uppercase;
  }
  .filters__sort {
    grid-auto-flow: column;
    align-items: center;
    gap: 0.75rem;
  }
  .filters__sort .select {
    border-color: transparent;
    border-block-end-color: var(--c-border);
    border-radius: 0;
  }
`;

export const theme = defineTheme({
  name: 'boutique',
  version: '1.0.0',
  settings,
  // Each meets WCAG AA contrast in every color scheme (src/theme.test.tsx).
  stylePresets: [
    { name: 'stylePresets.pearl', settings: {} },
    {
      name: 'stylePresets.rosewood',
      settings: {
        colorBackground: '#fff9f8',
        colorSurface: '#f8e9e6',
        colorText: '#34191f',
        colorAccent: '#8a3a4b',
        colorAccentText: '#ffffff',
        fontHeading: 'fraunces',
      },
    },
    {
      name: 'stylePresets.sage',
      settings: {
        colorBackground: '#fbfbf7',
        colorSurface: '#ebeee3',
        colorText: '#23291f',
        colorAccent: '#4a5a3a',
        colorAccentText: '#ffffff',
        fontHeading: 'lora',
        radius: 4,
      },
    },
    {
      name: 'stylePresets.noir',
      settings: {
        colorBackground: '#131012',
        colorSurface: '#1f1a1d',
        colorText: '#f5eeea',
        colorAccent: '#e3c2b0',
        colorAccentText: '#131012',
      },
    },
    {
      name: 'stylePresets.riviera',
      settings: {
        colorBackground: '#fcfdfe',
        colorSurface: '#e9f0f5',
        colorText: '#172530',
        colorAccent: '#1f4e6b',
        colorAccentText: '#ffffff',
        fontHeading: 'dm-sans',
        headingScale: 1.25,
        buttonCase: 'none',
        buttonRadius: 40,
        radius: 12,
      },
    },
    // Drawn for Persian and Arabic: one family for everything, a little larger.
    {
      name: 'stylePresets.jasmine',
      settings: {
        colorBackground: '#fffefa',
        colorSurface: '#f4f0e4',
        colorText: '#2b2618',
        colorAccent: '#7a5a1e',
        colorAccentText: '#ffffff',
        fontBody: 'vazirmatn',
        fontHeading: 'vazirmatn',
        headingWeight: '600',
        headingScale: 1.25,
        buttonCase: 'none',
        buttonWeight: '600',
        radius: 8,
      },
    },
  ],
  colorSchemes: COLOR_SCHEMES,
  locales: LOCALES,
  styles,
  sections: [
    header,
    campaign,
    categoryMosaic,
    productRail,
    shopTheLook,
    editorial,
    promises,
    productMain,
    // The page of a product is this theme's own.
    ...sharedSectionsWith(PieceGrid).filter(({ type }) => type !== 'product-main'),
  ],
});
