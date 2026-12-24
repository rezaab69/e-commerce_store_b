import { css, defineSection, editableAttributes, Image, RichText, s } from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

/** The collection page's title, with its description and image. */
export const collectionBanner = defineSection({
  type: 'collection-banner',
  name: 'sections.collectionBanner.name',
  templates: ['collection'],
  maxPerTemplate: 1,
  settings: {
    showDescription: s.checkbox({
      label: 'sections.collectionBanner.settings.showDescription',
      default: true,
    }),
    showImage: s.checkbox({ label: 'sections.collectionBanner.settings.showImage', default: true }),
    colorScheme: colorScheme('surface'),
  },
  presets: [{ name: 'sections.collectionBanner.name' }],
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'collection') return null;
    return storefront.collections.get({ id: route.resource.id });
  },
  Component: ({ settings, data: collection }) => {
    if (collection === null) return null;
    const image = settings.showImage ? collection.image : null;
    return (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width collection-banner" data-image={image === null ? undefined : ''}>
          <div className="collection-banner__text">
            <h1>{collection.title}</h1>
            {settings.showDescription ? (
              <RichText html={collection.descriptionHtml} className="rte" />
            ) : null}
          </div>
          {image === null ? null : (
            <div className="media collection-banner__media">
              <Image image={image} sizes="(min-width: 48em) 50vw, 100vw" priority />
            </div>
          )}
        </div>
      </section>
    );
  },
  styles: css`
    .collection-banner {
      display: grid;
      gap: 1.5rem;
      align-items: center;
    }
    .collection-banner__media {
      aspect-ratio: 16 / 9;
    }
    @media (min-width: 48em) {
      .collection-banner[data-image] {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
  `,
});
