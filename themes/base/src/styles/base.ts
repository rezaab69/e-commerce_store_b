// The theme's design tokens and shared styles (storefront §3, §14). Tokens read the custom
// properties the runtime makes of the global settings (`--sb-color-accent`, ...), with the
// defaults as fallbacks. Color schemes (`data-scheme`) map them to the roles components use:
// `--c-bg`, `--c-fg`, `--c-accent`, `--c-on-accent`, `--c-border`. Every rule uses logical
// properties, so the theme lays out right to left as it does left to right (NFR-I18N-02).
import { css } from '@sb/theme-sdk';

import { productDisplayStyles } from '../components/product-display.tsx';

export const baseStyles = css`
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }

  html {
    --page-width: var(--sb-page-width, 80rem);
    --gutter: clamp(1rem, 4vw, 2rem);
    --space: var(--sb-section-spacing, 56px);
    --radius: var(--sb-radius, 6px);
    /* A number without a unit, or none: then as round as everything else. */
    --button-radius: calc(var(--sb-button-radius) * 1px);
    --scale: var(--sb-heading-scale, 1.25);
    --heading-weight: var(--sb-heading-weight, 700);
    --font-body: var(
      --sb-font-body,
      system-ui,
      -apple-system,
      'Segoe UI',
      Roboto,
      'Noto Sans',
      sans-serif
    );
    --font-heading: var(--sb-font-heading, var(--font-body));
    font-size: var(--sb-font-scale, 100%);
    text-size-adjust: 100%;
  }

  /* Color schemes: the page is "default"; a section may choose another. */
  html,
  [data-scheme='default'] {
    --c-bg: var(--sb-color-background, #ffffff);
    --c-fg: var(--sb-color-text, #111827);
    --c-accent: var(--sb-color-accent, #1d4ed8);
    --c-on-accent: var(--sb-color-accent-text, #ffffff);
  }
  [data-scheme='surface'] {
    --c-bg: var(--sb-color-surface, #f3f4f6);
    --c-fg: var(--sb-color-text, #111827);
    --c-accent: var(--sb-color-accent, #1d4ed8);
    --c-on-accent: var(--sb-color-accent-text, #ffffff);
  }
  [data-scheme='inverse'] {
    --c-bg: var(--sb-color-text, #111827);
    --c-fg: var(--sb-color-background, #ffffff);
    --c-accent: var(--sb-color-background, #ffffff);
    --c-on-accent: var(--sb-color-text, #111827);
  }
  [data-scheme='accent'] {
    --c-bg: var(--sb-color-accent, #1d4ed8);
    --c-fg: var(--sb-color-accent-text, #ffffff);
    --c-accent: var(--sb-color-accent-text, #ffffff);
    --c-on-accent: var(--sb-color-accent, #1d4ed8);
  }
  /* Declared again with each scheme, as custom properties resolve where they are declared. */
  html,
  [data-scheme] {
    --c-border: color-mix(in srgb, var(--c-fg) 55%, var(--c-bg));
    --c-subtle: color-mix(in srgb, var(--c-fg) 6%, var(--c-bg));
  }
  [data-scheme] {
    background-color: var(--c-bg);
    color: var(--c-fg);
  }

  body {
    margin: 0;
    background-color: var(--c-bg);
    color: var(--c-fg);
    font-family: var(--font-body);
    line-height: 1.5;
    overflow-wrap: break-word;
  }

  /* The page's content fills at least the screen, so the footer starts below the fold. A section
     that streams in after the first paint then moves nothing a shopper sees (CLS, NFR-PERF-01),
     and a short page keeps its footer at the bottom. */
  #main-content {
    min-block-size: 100vh;
  }

  img {
    display: block;
    max-inline-size: 100%;
    block-size: auto;
  }

  h1,
  h2,
  h3,
  h4 {
    margin-block: 0 0.5em;
    font-family: var(--font-heading);
    font-weight: var(--heading-weight);
    line-height: 1.2;
    /* A long word breaks before it makes its column, and the page, wider than a phone. */
    overflow-wrap: anywhere;
  }
  h4,
  .h4 {
    font-size: calc(1rem * var(--scale));
  }
  h3,
  .h3 {
    font-size: calc(1rem * var(--scale) * var(--scale));
  }
  h2,
  .h2 {
    font-size: calc(1rem * var(--scale) * var(--scale) * var(--scale));
  }
  h1,
  .h1 {
    font-size: calc(1rem * var(--scale) * var(--scale) * var(--scale));
  }
  @media (min-width: 48em) {
    h1,
    .h1 {
      font-size: calc(1rem * var(--scale) * var(--scale) * var(--scale) * var(--scale));
    }
  }
  p {
    margin-block: 0 1em;
  }

  a {
    color: inherit;
    text-underline-offset: 0.2em;
  }

  :focus-visible {
    outline: 2px solid var(--c-fg);
    outline-offset: 2px;
  }

  .page-width {
    max-inline-size: var(--page-width);
    margin-inline: auto;
    padding-inline: var(--gutter);
  }

  .section {
    padding-block: var(--space);
  }
  .section__header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-block-end: 1.5rem;
  }
  .section__header > :is(h1, h2) {
    margin: 0;
  }
  [data-alignment='center'] {
    text-align: center;
  }
  [data-alignment='end'] {
    text-align: end;
  }
  .rte > :last-child {
    margin-block-end: 0;
  }

  .visually-hidden {
    position: absolute !important;
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  /* Against the screen: the wrapper of a header that stays is a box of its own, further down. */
  .skip-link {
    position: fixed;
    inset-inline-start: 1rem;
    inset-block-start: 1rem;
    z-index: 100;
    padding: 0.75rem 1rem;
    background-color: var(--c-bg);
    color: var(--c-fg);
    transform: translateY(-200%);
  }
  .skip-link:focus {
    transform: none;
  }

  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-block-size: 2.75rem;
    padding-block: 0.5rem;
    padding-inline: 1.5rem;
    border: 2px solid var(--c-accent);
    border-radius: var(--button-radius, var(--radius));
    background-color: var(--c-accent);
    color: var(--c-on-accent);
    font: inherit;
    font-weight: var(--sb-button-weight, 600);
    text-align: center;
    text-transform: var(--sb-button-case, none);
    text-decoration: none;
    cursor: pointer;
  }
  .button--secondary {
    border-color: currentColor;
    background-color: transparent;
    color: var(--c-fg);
  }
  .button--full {
    inline-size: 100%;
  }
  .button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .icon {
    inline-size: 1.5rem;
    block-size: 1.5rem;
    flex: none;
  }
  /* Icons that point somewhere mirror where text runs from right to left (UX §9). */
  [dir='rtl'] .icon--directional {
    transform: scaleX(-1);
  }
  .icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2.75rem;
    min-block-size: 2.75rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .icon-button:disabled {
    cursor: not-allowed;
    opacity: 0.4;
  }

  .field {
    display: grid;
    gap: 0.25rem;
  }
  .field__label {
    font-weight: 600;
  }
  .input,
  .select {
    min-block-size: 2.75rem;
    inline-size: 100%;
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
    border: 1px solid var(--c-border);
    border-radius: var(--radius);
    background-color: var(--c-bg);
    color: var(--c-fg);
    font: inherit;
  }

  .quantity__control {
    display: inline-flex;
    align-items: center;
    inline-size: fit-content;
    border: 1px solid var(--c-border);
    border-radius: var(--radius);
  }
  .quantity__input {
    inline-size: 4rem;
    border: 0;
    text-align: center;
    appearance: textfield;
  }
  .quantity__input::-webkit-inner-spin-button,
  .quantity__input::-webkit-outer-spin-button {
    margin: 0;
    appearance: none;
  }

  .cart-link {
    display: contents;
  }
  .cart-link__link {
    position: relative;
  }
  /* Over the icon's corner, so that its arrival moves nothing. */
  .cart-count {
    position: absolute;
    inset-block-start: 0.125rem;
    inset-inline-end: 0;
    min-inline-size: 1.25rem;
    padding-inline: 0.25rem;
    border-radius: 999px;
    background-color: var(--c-accent);
    color: var(--c-on-accent);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.25rem;
    text-align: center;
  }
  .cart {
    display: grid;
    gap: 1.5rem;
    align-content: start;
  }
  .cart:focus {
    outline: none;
  }
  .cart p {
    margin: 0;
  }
  .cart__lines,
  .cart__notices ul,
  .cart-line__properties {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .cart__notices {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .cart-line {
    display: grid;
    grid-template-columns: 5rem minmax(0, 1fr) auto;
    gap: 1rem;
    padding-block: 1rem;
    border-block-end: 1px solid var(--c-border);
  }
  .cart-line__media {
    align-self: start;
  }
  .cart-line__info {
    display: grid;
    gap: 0.25rem;
    justify-items: start;
  }
  .cart-line__title,
  .cart-line__problem,
  .cart-line__total {
    font-weight: 600;
  }
  .cart-line__title a {
    text-decoration: none;
  }
  .cart-line__title a:hover {
    text-decoration: underline;
  }
  .cart-line__problem {
    padding-inline-start: 0.5rem;
    border-inline-start: 0.25rem solid currentColor;
  }
  .cart-line__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-block-start: 0.5rem;
  }
  .cart-line__remove {
    min-block-size: 2.75rem;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .cart-discounts {
    display: grid;
    gap: 0.75rem;
  }
  .cart-discounts ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .cart-discounts li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 1rem;
  }
  .cart-discounts__code {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .cart-discounts__entry {
    display: flex;
    gap: 0.5rem;
  }
  .cart-discounts__entry .input {
    flex: 1;
    min-inline-size: 0;
  }
  .cart-totals {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.25rem 1rem;
    margin: 0;
  }
  .cart-totals dd {
    margin: 0;
    text-align: end;
  }
  .cart-totals__total {
    font-size: 1.25rem;
    font-weight: 600;
  }
  .cart-totals__later {
    font-size: 0.875rem;
  }
  .cart-drawer {
    inset-block: 0;
    inset-inline: auto 0;
    inline-size: min(28rem, 100vw);
    max-inline-size: none;
    block-size: 100dvh;
    max-block-size: none;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: var(--c-bg);
    color: var(--c-fg);
  }
  .cart-drawer::backdrop {
    background-color: rgb(0 0 0 / 0.5);
  }
  .cart-drawer__panel {
    min-block-size: 100%;
    padding: 1rem;
  }
  .cart-drawer__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-block-end: 1rem;
  }
  .cart-drawer__header h2 {
    margin: 0;
  }

  .search-form {
    display: flex;
    gap: 0.5rem;
    align-items: flex-end;
  }
  .search-form .field {
    flex: 1;
  }

  .predictive-search {
    position: relative;
    display: grid;
    gap: 0.25rem;
  }
  .suggestions {
    position: absolute;
    inset-block-start: 100%;
    inset-inline: 0;
    z-index: 20;
    margin-block-start: 0.25rem;
    padding-block: 0.25rem;
    border: 1px solid var(--c-border);
    border-radius: var(--radius);
    background-color: var(--c-bg);
    color: var(--c-fg);
    box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.12);
    max-block-size: min(28rem, 70vh);
    overflow-y: auto;
  }
  .suggestions ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .suggestions__heading {
    display: block;
    padding-block: 0.5rem 0.25rem;
    padding-inline: 0.75rem;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .suggestions__option {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-block-size: 2.75rem;
    padding-block: 0.25rem;
    padding-inline: 0.75rem;
    cursor: pointer;
  }
  .suggestions__option:hover,
  .suggestions__option[aria-selected='true'] {
    background-color: var(--c-accent);
    color: var(--c-on-accent);
  }
  .suggestions__thumbnail {
    flex: none;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    border-radius: var(--radius);
    object-fit: cover;
  }
  .suggestions__title {
    flex: 1;
  }
  .suggestions__notice {
    margin: 0;
    padding-block: 0.5rem;
    padding-inline: 0.75rem;
  }

  .listing {
    display: grid;
    gap: 1.5rem;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 1rem;
  }
  .filters__panel {
    flex-basis: 100%;
  }
  .filters__summary {
    min-block-size: 2.75rem;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    font-weight: 600;
    cursor: pointer;
  }
  /* The marker a flex summary loses, as the header's submenus show it. */
  .filters__summary::after {
    content: '▾';
    font-size: 0.75em;
  }
  .filters__panel[open] > .filters__summary::after {
    content: '▴';
  }
  .filters__panel[open] {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
    gap: 1rem;
  }
  .filters__panel[open] > .filters__summary {
    grid-column: 1 / -1;
  }
  .filters__group {
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }
  .filters__legend {
    padding: 0;
    margin-block-end: 0.25rem;
    font-weight: 600;
  }
  .filters__values {
    margin: 0;
    padding: 0;
    list-style: none;
    max-block-size: 14rem;
    overflow-y: auto;
  }
  .filters__choice {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-block-size: 2.75rem;
    cursor: pointer;
  }
  .filters__choice input {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    accent-color: var(--c-accent);
  }
  .filters__price {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .filters__price > legend {
    grid-column: 1 / -1;
  }
  .active-filters ul {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    min-block-size: 2.75rem;
    padding-inline: 0.75rem;
    border: 1px solid var(--c-border);
    border-radius: 999px;
    text-decoration: none;
  }
  .chip:hover {
    border-color: currentColor;
  }
  .active-filters__clear {
    display: inline-flex;
    align-items: center;
    min-block-size: 2.75rem;
    padding-inline: 0.5rem;
  }
  .pagination {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1rem;
  }
  .notice {
    padding-block: 0.75rem;
    padding-inline: 1rem;
    border: 1px solid var(--c-border);
    border-inline-start-width: 0.25rem;
    border-radius: var(--radius);
  }

  .badge {
    display: inline-block;
    padding-block: 0.125rem;
    padding-inline: 0.5rem;
    border: 1px solid currentColor;
    border-radius: var(--radius);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2rem 1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .grid--single {
    grid-template-columns: minmax(0, 1fr);
  }
  @media (min-width: 48em) {
    .grid {
      grid-template-columns: repeat(var(--columns, 4), minmax(0, 1fr));
      gap: 2.5rem 1.5rem;
    }
    .grid[data-columns='2'] {
      --columns: 2;
    }
    .grid[data-columns='3'] {
      --columns: 3;
    }
    .grid[data-columns='4'] {
      --columns: 4;
    }
  }

  .media {
    position: relative;
    overflow: hidden;
    border-radius: var(--radius);
    background-color: var(--c-subtle);
    aspect-ratio: 1;
  }
  .media > img {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .card {
    position: relative;
    display: grid;
    gap: 0.75rem;
    align-content: start;
  }
  .card__title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }
  .card__link {
    text-decoration: none;
  }
  .card__link::after {
    position: absolute;
    inset: 0;
    content: '';
  }
  .card__link:focus-visible {
    outline: none;
  }
  .card:focus-within {
    outline: 2px solid var(--c-fg);
    outline-offset: 4px;
  }
  .card:hover .card__link {
    text-decoration: underline;
  }
  .card__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .rating {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
    align-items: center;
    margin: 0;
    font-size: 0.875rem;
  }
  /* Beside the heading of a product, whose line is higher. */
  h1 + .rating {
    margin-block-start: 0.5rem;
  }
  .stars {
    inline-size: 5.5rem;
    block-size: 1.1rem;
    fill: currentColor;
  }
  .stars__empty {
    opacity: 0.25;
  }
  /* The first star is where a line of text begins. */
  [dir='rtl'] .stars {
    transform: scaleX(-1);
  }
  .card__vendor {
    margin: 0;
    font-size: 0.875rem;
  }

  .price s {
    margin-inline-start: 0.25rem;
  }

  ${productDisplayStyles}

  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
`;
