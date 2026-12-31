import { colorScheme } from '@sb/theme-base/kit';
import { css, defineSection, editable, editableAttributes, Image, Link, s } from '@sb/theme-sdk';

import { t } from '../text.ts';

/** The ways into the shop as pictures: the first is the largest, and names stand on them. */
export const categoryMosaic = defineSection({
  type: 'category-mosaic',
  name: 'sections.categoryMosaic.name',
  category: 'products',
  maxPerTemplate: 3,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    collections: s.collectionList({
      label: 'settings.collections',
      info: 'sections.categoryMosaic.settings.collectionsInfo',
      max: 6,
    }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.categoryMosaic.name' }],
  async loader({ settings, storefront }) {
    return settings.collections.length === 0
      ? storefront.collections.all({ limit: 5 })
      : storefront.collections.list(settings.collections);
  },
  Component: ({ settings, data }) =>
    data === null || data.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          <div className="section__header">
            <h2 {...editable('heading')}>{settings.heading ?? t('categories.heading')}</h2>
          </div>
          <ul className="mosaic" data-count={data.length}>
            {data.map((collection, index) => (
              <li key={collection.id} className="mosaic__tile">
                <Link
                  to={`/collections/${encodeURIComponent(collection.handle)}`}
                  className="mosaic__link"
                >
                  <span
                    className="mosaic__picture"
                    data-empty={collection.image === null ? '' : undefined}
                  >
                    <Image
                      image={collection.image}
                      sizes={
                        index === 0
                          ? '(min-width: 48em) 50vw, 100vw'
                          : '(min-width: 48em) 25vw, 50vw'
                      }
                      decorative
                    />
                  </span>
                  <span className="mosaic__name">{collection.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    ),
  styles: css`
    .mosaic {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.75rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mosaic__tile {
      position: relative;
      aspect-ratio: 3 / 4;
    }
    /* On a phone the first runs across the page when the others then stand in pairs. */
    .mosaic:is([data-count='1'], [data-count='3'], [data-count='5']) > :first-child {
      grid-column: 1 / -1;
      aspect-ratio: 1;
    }
    .mosaic__link {
      position: relative;
      display: block;
      block-size: 100%;
      overflow: hidden;
      border-radius: var(--radius);
      text-decoration: none;
    }
    .mosaic__picture {
      display: block;
      block-size: 100%;
      background-color: var(--c-subtle);
    }
    .mosaic__picture[data-empty] {
      background-image: linear-gradient(160deg, var(--c-subtle), var(--c-line));
    }
    .mosaic__picture img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
      transition: transform 0.8s cubic-bezier(0.2, 0.7, 0.2, 1);
    }
    .mosaic__name {
      position: absolute;
      inset-block-end: 0.75rem;
      inset-inline: 0.75rem;
      inline-size: fit-content;
      max-inline-size: calc(100% - 1.5rem);
      padding-block: 0.5rem;
      padding-inline: 1rem;
      border-radius: var(--button-radius, var(--radius));
      background-color: var(--c-bg);
      color: var(--c-fg);
      font-family: var(--font-heading);
      font-size: clamp(1rem, 0.85rem + 0.6vw, 1.375rem);
      line-height: 1.3;
    }
    .mosaic__link:hover .mosaic__name {
      text-decoration: underline;
      text-underline-offset: 0.25em;
    }
    @media (hover: hover) {
      .mosaic__link:hover img {
        transform: scale(1.04);
      }
    }
    @media (min-width: 48em) {
      .mosaic {
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 1.25rem;
      }
      .mosaic[data-count='2'] > *,
      .mosaic:is([data-count='1'], [data-count='3'], [data-count='5']) > :first-child {
        grid-column: span 2;
      }
      .mosaic:is([data-count='3'], [data-count='5']) > :first-child {
        aspect-ratio: auto;
      }
      .mosaic[data-count='5'] > :first-child {
        grid-row: span 2;
      }
      /* As tall as the others beside it, whatever its picture. */
      .mosaic:is([data-count='3'], [data-count='5']) > :first-child .mosaic__link {
        position: absolute;
        inset: 0;
      }
      .mosaic[data-count='2'] > *,
      .mosaic[data-count='1'] > :first-child {
        aspect-ratio: 4 / 3;
      }
      .mosaic[data-count='1'] > :first-child {
        grid-column: 1 / -1;
        aspect-ratio: 5 / 2;
      }
      .mosaic[data-count='6'] {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      .mosaic[data-count='6'] > * {
        aspect-ratio: 4 / 5;
      }
    }
  `,
});
