import { colorScheme } from '@sb/theme-base/kit';
import { css, defineSection, editable, editableAttributes, Image, Link, s } from '@sb/theme-sdk';

import { t } from '../text.ts';

/** Collections as small round pictures in a row that scrolls, the first ones while none is picked. */
export const categoryStrip = defineSection({
  type: 'category-strip',
  name: 'sections.categoryStrip.name',
  category: 'products',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    collections: s.collectionList({ label: 'settings.collections', max: 16 }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.categoryStrip.name' }],
  async loader({ settings, storefront }) {
    return settings.collections.length === 0
      ? storefront.collections.all({ limit: 10 })
      : storefront.collections.list(settings.collections);
  },
  Component: ({ settings, data }) =>
    data === null || data.length === 0 ? null : (
      <section
        className="category-strip"
        aria-label={settings.heading ?? t('header.categories')}
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          {settings.heading === null ? null : (
            <h2 className="h4" {...editable('heading')}>
              {settings.heading}
            </h2>
          )}
          <ul className="category-strip__list">
            {data.map((collection) => (
              <li key={collection.id}>
                <Link
                  to={`/collections/${encodeURIComponent(collection.handle)}`}
                  className="category-strip__link"
                >
                  <span className="category-strip__media">
                    <Image image={collection.image} sizes="5rem" decorative />
                  </span>
                  {collection.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    ),
  styles: css`
    .category-strip {
      padding-block: 1.25rem;
    }
    .category-strip__list {
      display: flex;
      gap: 1rem;
      margin: 0;
      /* Room for the focus ring, which the scrolling row would cut off. */
      padding: 4px;
      overflow-x: auto;
      list-style: none;
    }
    .category-strip__link {
      display: grid;
      gap: 0.5rem;
      justify-items: center;
      inline-size: 6rem;
      font-size: 0.875rem;
      text-align: center;
      text-decoration: none;
    }
    .category-strip__link:hover {
      text-decoration: underline;
    }
    .category-strip__media {
      inline-size: 5rem;
      block-size: 5rem;
      overflow: hidden;
      border-radius: 50%;
      background-color: var(--c-subtle);
    }
    .category-strip__media img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
  `,
});
