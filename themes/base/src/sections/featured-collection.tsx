import { css, defineSection, editable, editableAttributes, Link, s } from '@sb/theme-sdk';

import { ArrowIcon } from '../components/icons.tsx';
import { forGrid } from '../components/product-card.tsx';
import { colorScheme, columns } from '../settings.ts';
import { t } from '../text.ts';

/** Products of a collection the merchant picks; nothing until one is picked. */
export const featuredCollectionWith = forGrid((ProductGrid) =>
  defineSection({
    type: 'featured-collection',
    name: 'sections.featuredCollection.name',
    category: 'products',
    maxPerTemplate: 5,
    settings: {
      heading: s.text({ label: 'settings.heading', maxLength: 120 }),
      collection: s.collection({ label: 'settings.collection' }),
      count: s.range({ label: 'settings.productCount', min: 2, max: 12, step: 1, default: 4 }),
      columns: columns('4'),
      showVendor: s.checkbox({ label: 'settings.showVendor' }),
      showViewAll: s.checkbox({
        label: 'sections.featuredCollection.settings.showViewAll',
        default: true,
      }),
      colorScheme: colorScheme(),
    },
    presets: [
      { name: 'sections.featuredCollection.name' },
      {
        name: 'presets.newArrivals',
        settings: { heading: 'placeholders.newArrivals', count: 8, columns: '4', showVendor: true },
      },
    ],
    async loader({ settings, storefront }) {
      if (settings.collection === null) return null;
      const [collection, products] = await Promise.all([
        storefront.collections.get({ id: settings.collection }),
        storefront.collections.products(settings.collection, { limit: settings.count }),
      ]);
      return collection === null ? null : { collection, products };
    },
    Component: ({ settings, data }) =>
      data === null || data.products.length === 0 ? null : (
        <section
          className="section"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
        >
          <div className="page-width">
            <div className="section__header">
              <h2 {...editable('heading')}>{settings.heading ?? data.collection.title}</h2>
              {settings.showViewAll ? (
                <Link
                  to={`/collections/${encodeURIComponent(data.collection.handle)}`}
                  className="view-all"
                >
                  <span>{t('general.viewAll')}</span>
                  <span className="visually-hidden">{data.collection.title}</span>
                  <ArrowIcon />
                </Link>
              ) : null}
            </div>
            <ProductGrid
              products={data.products}
              columns={settings.columns}
              showVendor={settings.showVendor}
            />
          </div>
        </section>
      ),
    styles: css`
      .view-all {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        min-block-size: 2.75rem;
      }
    `,
  }),
);
