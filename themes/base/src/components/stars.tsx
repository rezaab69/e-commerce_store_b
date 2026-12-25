// A rating as stars (CAT-011), filled as far as the average goes. The text says the same for who does
// not see them; the drawing has no text, so it is the same in every language.
import type { StorefrontRating } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { t } from '../text.ts';

const STAR = 'm10 1.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.6 7.7l5.8-.8Z';
const PLACES = [0, 20, 40, 60, 80] as const;

const FiveStars = (): JSX.Element => (
  <>
    {PLACES.map((x) => (
      <path key={x} d={STAR} transform={`translate(${String(x)})`} />
    ))}
  </>
);

/** `rating` of five stars. */
export function Stars({ rating }: { readonly rating: number }): JSX.Element {
  return (
    <svg
      className="stars"
      viewBox="0 0 100 20"
      role="img"
      aria-label={t('reviews.ofFive', { rating })}
    >
      <g className="stars__empty">
        <FiveStars />
      </g>
      <svg width={rating * 20} height="20" overflow="hidden">
        <FiveStars />
      </svg>
    </svg>
  );
}

/** The average of a product's reviews, and how many there are; nothing without one. */
export function RatingLine({
  rating,
}: {
  readonly rating: StorefrontRating | null;
}): JSX.Element | null {
  return rating === null ? null : (
    <p className="rating">
      <Stars rating={rating.average} />
      <span>{t('reviews.count', { count: rating.count })}</span>
    </p>
  );
}
