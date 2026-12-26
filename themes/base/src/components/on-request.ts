import { css } from '@sb/theme-sdk';

export const onRequestStyles = css`
  .on-request {
    position: relative;
    display: grid;
    overflow: hidden;
    border-radius: var(--radius);
    background-color: var(--c-subtle);
    aspect-ratio: 16 / 9;
  }
  .on-request > * {
    grid-area: 1 / 1;
  }
  .on-request > img,
  .on-request > iframe {
    inline-size: 100%;
    block-size: 100%;
    border: 0;
    object-fit: cover;
  }
  .on-request__ask {
    position: relative;
    display: grid;
    gap: 0.5rem;
    align-self: end;
    justify-items: center;
    margin: 1rem;
    padding: 0.75rem 1rem;
    border-radius: var(--radius);
    background-color: var(--c-bg);
    color: var(--c-fg);
    font-size: 0.875rem;
    text-align: center;
  }
  .on-request__ask p {
    margin: 0;
  }
`;
