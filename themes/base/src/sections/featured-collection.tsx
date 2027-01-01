import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Link,
  type ProductSort,
  s,
} from '@sb/theme-sdk';

import { ArrowIcon } from '../components/icons.tsx';
import { forGrid } from '../components/product-card.tsx';
import { ProductDisplay, productDisplay, productLayout } from '../components/product-display.tsx';
import { colorScheme, columns } from '../settings.ts';
import { t } from '../text.ts';

/** The merchant's words for the sorts a shopper knows; `collection` is the collection's own order. */
const SORTS = {
  collection: null,
  newest: '-createdAt',
  'price-up': 'price',
  'price-down': '-price',
  title: 'title',
} as const satisfies Readonly<Record<string, ProductSort | null>>;

/** Everything of a collection, on its first page. */
const EVERYTHING = {
  available: null,
  vendors: [],
  productTypes: [],
  tags: [],
  options: [],
  price: { min: null, max: null },
  cursor: null,
} as const;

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
      sort: s.select({
        label: 'productDisplay.sort',
        options: [
          { value: 'collection', label: 'productDisplay.sorts.collection' },
          { value: 'newest', label: 'productDisplay.sorts.newest' },
          { value: 'price-up', label: 'productDisplay.sorts.price_up' },
          { value: 'price-down', label: 'productDisplay.sorts.price_down' },
          { value: 'title', label: 'productDisplay.sorts.title' },
        ],
        default: 'collection',
      }),
      layout: productLayout,
      columns: columns('4'),
      showVendor: s.checkbox({ label: 'settings.showVendor' }),
      showViewAll: s.checkbox({
        label: 'sections.featuredCollection.settings.showViewAll',
        default: true,
      }),
      ...productDisplay,
      colorScheme: colorScheme(),
    },
    presets: [
      { name: 'sections.featuredCollection.name' },
      {
        name: 'presets.newArrivals',
        settings: { heading: 'placeholders.newArrivals', count: 8, columns: '4', showVendor: true },
      },
      {
        name: 'presets.collectionCarousel',
        settings: { count: 10, layout: 'carousel', imageShape: 'portrait' },
      },
    ],
    async loader({ settings, storefront }) {
      if (settings.collection === null) return null;
      const { collection: id, count: limit } = settings;
      const sort = SORTS[settings.sort];
      const [collection, products] = await Promise.all([
        storefront.collections.get({ id }),
        sort === null
          ? storefront.collections.products(id, { limit })
          : storefront.collections
              .listing(id, { ...EVERYTHING, sort }, { limit, facets: false })
              .then((page) => page?.products ?? []),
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
            <ProductDisplay settings={settings}>
              <ProductGrid
                products={data.products}
                columns={settings.columns}
                showVendor={settings.showVendor}
              />
            </ProductDisplay>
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
