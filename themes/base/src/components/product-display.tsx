// How a list of products looks beyond its columns (1.16.0): as a grid or a row to swipe through, the
// shape of the pictures, where the words stand, and what a card says. Rules on the classes that the
// cards of every first-party theme have, so that a theme's own cards follow them too.
import { css, s } from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

const label = (key: string) => `productDisplay.${key}`;

export const productDisplay = {
  imageShape: s.select({
    label: label('imageShape'),
    options: [
      { value: 'theme', label: label('imageShapes.theme') },
      { value: 'square', label: label('imageShapes.square') },
      { value: 'portrait', label: label('imageShapes.portrait') },
      { value: 'landscape', label: label('imageShapes.landscape') },
    ],
    default: 'theme',
  }),
  cardAlignment: s.alignment({ label: label('cardAlignment'), default: 'start' }),
  showRating: s.checkbox({ label: label('showRating'), default: true }),
  showBadges: s.checkbox({ label: label('showBadges'), default: true }),
};

export const productLayout = s.segmented({
  label: label('layout'),
  options: [
    { value: 'grid', label: label('layouts.grid') },
    { value: 'carousel', label: label('layouts.carousel') },
  ],
  default: 'grid',
});

interface ProductDisplayProps {
  readonly settings: {
    readonly layout?: string;
    readonly imageShape: string;
    readonly cardAlignment: string;
    readonly showRating: boolean;
    readonly showBadges: boolean;
  };
  readonly children: ReactNode;
}

/** Around a theme's own grid; nothing at all while everything is as the theme has it. */
export function ProductDisplay({ settings, children }: ProductDisplayProps): JSX.Element {
  const { layout = 'grid', imageShape, cardAlignment, showRating, showBadges } = settings;
  const asTheme =
    layout === 'grid' &&
    imageShape === 'theme' &&
    cardAlignment === 'start' &&
    showRating &&
    showBadges;
  if (asTheme) return <>{children}</>;
  return (
    <div
      className="product-list"
      data-layout={layout}
      data-shape={imageShape}
      data-align={cardAlignment}
      data-rating={showRating ? undefined : 'off'}
      data-badges={showBadges ? undefined : 'off'}
    >
      {children}
    </div>
  );
}

export const productDisplayStyles = css`
  .product-list[data-shape='square'] .card .media {
    aspect-ratio: 1;
  }
  .product-list[data-shape='portrait'] .card .media {
    aspect-ratio: 3 / 4;
  }
  .product-list[data-shape='landscape'] .card .media {
    aspect-ratio: 4 / 3;
  }
  .product-list[data-align='center'] .card {
    text-align: center;
  }
  .product-list[data-align='end'] .card {
    text-align: end;
  }
  .product-list[data-align='center'] .card :is(.card__meta, .rating) {
    justify-content: center;
  }
  .product-list[data-align='end'] .card :is(.card__meta, .rating) {
    justify-content: flex-end;
  }
  .product-list[data-rating='off'] .card .rating,
  .product-list[data-badges='off'] .card :is(.badge, .piece__badge) {
    display: none;
  }
  .product-list[data-layout='carousel'] > ul {
    display: grid;
    grid-template-columns: none;
    grid-auto-flow: column;
    grid-auto-columns: min(62%, 17rem);
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    /* Room for the focus rings of the cards. */
    margin: -0.5rem;
    padding: 0.5rem 0.5rem 1rem;
    scroll-padding-inline: 0.5rem;
  }
  .product-list[data-layout='carousel'] > ul > li {
    scroll-snap-align: start;
  }
  @media (min-width: 48em) {
    .product-list[data-layout='carousel'] > ul {
      grid-auto-columns: calc(
        (100% - (var(--columns, 4) - 1) * 1.5rem) / (var(--columns, 4) + 0.25)
      );
    }
  }
`;
