// Styles that every page has. The settings arrive as custom properties: `colorAccent` is
// `--sb-color-accent`. Write logical properties only (`margin-inline-start`, not `margin-left`):
// stores in Persian or Arabic read from right to left.
import { css } from '@sb/theme-sdk';

export const styles = css`
  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }
  html,
  [data-scheme='default'] {
    --bg: var(--sb-color-background, #ffffff);
    --fg: var(--sb-color-text, #18181b);
    --accent: var(--sb-color-accent, #115e59);
    --on-accent: var(--sb-color-accent-text, #ffffff);
  }
  [data-scheme='surface'] {
    --bg: var(--sb-color-surface, #f4f4f5);
    --fg: var(--sb-color-text, #18181b);
    --accent: var(--sb-color-accent, #115e59);
    --on-accent: var(--sb-color-accent-text, #ffffff);
  }
  [data-scheme='inverse'] {
    --bg: var(--sb-color-text, #18181b);
    --fg: var(--sb-color-background, #ffffff);
    --accent: var(--sb-color-background, #ffffff);
    --on-accent: var(--sb-color-text, #18181b);
  }
  [data-scheme='accent'] {
    --bg: var(--sb-color-accent, #115e59);
    --fg: var(--sb-color-accent-text, #ffffff);
    --accent: var(--sb-color-accent-text, #ffffff);
    --on-accent: var(--sb-color-accent, #115e59);
  }
  body {
    margin: 0;
    background-color: var(--bg);
    color: var(--fg);
    font-family: var(--sb-font-body, system-ui, sans-serif);
    line-height: 1.5;
  }
  [data-scheme] {
    background-color: var(--bg);
    color: var(--fg);
  }
  h1,
  h2,
  h3 {
    margin: 0;
    line-height: 1.2;
    text-wrap: balance;
  }
  a {
    color: inherit;
  }
  img {
    display: block;
    max-inline-size: 100%;
    block-size: auto;
  }
  :focus-visible {
    outline: 0.1875rem solid currentColor;
    outline-offset: 0.1875rem;
  }
  .wrap {
    inline-size: min(100% - 2rem, var(--sb-page-width, 80rem));
    margin-inline: auto;
    padding-block: 2.5rem;
  }
  .stack {
    display: grid;
    gap: 1.25rem;
    align-content: start;
    justify-items: start;
  }
  .narrow {
    max-inline-size: 44rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
    gap: 1.5rem;
    inline-size: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 2.75rem;
    padding: 0.5rem 1.25rem;
    border: 0.0625rem solid var(--accent);
    background-color: var(--accent);
    color: var(--on-accent);
    font: inherit;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .button--quiet {
    background-color: transparent;
    color: inherit;
    border-color: currentColor;
  }
  .field {
    display: grid;
    gap: 0.25rem;
    inline-size: 100%;
  }
  .input {
    inline-size: 100%;
    min-block-size: 2.75rem;
    padding: 0.5rem 0.75rem;
    border: 0.0625rem solid color-mix(in srgb, var(--fg) 55%, var(--bg));
    background-color: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .links a {
    display: inline-flex;
    align-items: center;
    min-block-size: 2.75rem;
  }
  @media (prefers-reduced-motion: no-preference) {
    html {
      scroll-behavior: smooth;
    }
  }
`;
