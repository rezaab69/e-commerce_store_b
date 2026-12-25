import { css, defineSection, editable, editableAttributes, formatDate, s } from '@sb/theme-sdk';

import { RatingLine, Stars } from '../components/stars.tsx';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** Where the stars beside the product's title lead. */
const REVIEWS_ID = 'reviews';

/**
 * What shoppers wrote about the page's product (CAT-011); nothing while there is no review. Each is of
 * a purchase, and is plain text: an address in one is no link.
 */
export const productReviews = defineSection({
  type: 'product-reviews',
  name: 'sections.productReviews.name',
  category: 'proof',
  templates: ['product'],
  maxPerTemplate: 1,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    count: s.range({
      label: 'sections.productReviews.settings.count',
      min: 3,
      max: 48,
      step: 3,
      default: 9,
    }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.productReviews.name' }],
  async loader({ settings, route, storefront }) {
    if (route.resource?.type !== 'product') return null;
    return storefront.products.reviews(route.resource.id, { limit: settings.count });
  },
  Component: ({ settings, data }) =>
    data === null || data.reviews.length === 0 ? null : (
      <section
        id={REVIEWS_ID}
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          <div className="section__header">
            <h2 {...editable('heading')}>{settings.heading ?? t('reviews.title')}</h2>
          </div>
          <RatingLine rating={data.rating} />
          <ul className="reviews">
            {data.reviews.map((review) => (
              <li key={`${review.createdAt}-${review.authorName}`} className="review">
                <Stars rating={review.rating} />
                {review.title === '' ? null : <h3 className="h4">{review.title}</h3>}
                {review.body === '' ? null : <p className="review__text">{review.body}</p>}
                <p className="review__by">
                  <bdi>{review.authorName}</bdi>{' '}
                  <time dateTime={review.createdAt}>{formatDate(review.createdAt)}</time>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    ),
  styles: css`
    .reviews {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
      gap: 1.5rem;
      margin: 1.5rem 0 0;
      padding: 0;
      list-style: none;
    }
    .review {
      display: grid;
      gap: 0.5rem;
      align-content: start;
      padding: 1.5rem;
      border: 1px solid var(--c-border);
      border-radius: var(--radius);
      overflow-wrap: anywhere;
    }
    .review > * {
      margin: 0;
    }
    .review__text {
      white-space: pre-line;
    }
    .review__by {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.75rem;
      font-size: 0.875rem;
    }
  `,
});
