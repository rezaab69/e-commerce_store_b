import { defineSection, editable, Link, listingUrl, readListing, s } from '@sb/theme-sdk';

import { ProductGrid } from '../product-grid.tsx';
import { t } from '../text.ts';

/** Some products of a collection, on any page. */
export const featuredCollection = defineSection({
  type: 'featured-collection',
  name: 'sections.featuredCollection',
  category: 'products',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    collection: s.collection({ label: 'settings.collection' }),
    count: s.range({ label: 'settings.count', min: 2, max: 12, step: 1, default: 4 }),
  },
  presets: [
    { name: 'sections.featuredCollection', settings: { heading: 'placeholders.newArrivals' } },
  ],
  loader: async ({ settings, storefront }) =>
    settings.collection === null
      ? null
      : storefront.collections.products(settings.collection, { limit: settings.count }),
  Component: ({ settings, data }) => (
    <section className="wrap stack">
      <h2 {...editable('heading')}>{settings.heading ?? t('collection.featured')}</h2>
      {data === null || data.length === 0 ? (
        <p>{t('collection.empty')}</p>
      ) : (
        <ProductGrid products={data} />
      )}
    </section>
  ),
});

/** The page of one collection. */
export const collectionMain = defineSection({
  type: 'collection-main',
  name: 'sections.collectionMain',
  templates: ['collection'],
  maxPerTemplate: 1,
  settings: {
    count: s.range({ label: 'settings.count', min: 4, max: 48, step: 4, default: 24 }),
  },
  presets: [{ name: 'sections.collectionMain' }],
  async loader({ settings, storefront, route }) {
    if (route.resource?.type !== 'collection') return null;
    // The address says how the shopper filtered and sorted; the SDK reads it.
    const listing = readListing(route);
    const [collection, products] = await Promise.all([
      storefront.collections.get({ id: route.resource.id }),
      storefront.collections.listing(route.resource.id, listing, { limit: settings.count }),
    ]);
    return collection === null || products === null ? null : { collection, listing, products };
  },
  Component: ({ data, route }) =>
    data === null ? null : (
      <section className="wrap stack">
        <h1>{data.collection.title}</h1>
        {data.products.products.length === 0 ? (
          <p>{t('collection.empty')}</p>
        ) : (
          <ProductGrid products={data.products.products} />
        )}
        {data.products.nextCursor === null ? null : (
          <Link
            to={listingUrl(route, { ...data.listing, cursor: data.products.nextCursor })}
            className="button button--quiet"
          >
            {t('collection.next')}
          </Link>
        )}
      </section>
    ),
});

/** The page of all collections. */
export const collectionList = defineSection({
  type: 'collection-list',
  name: 'sections.collectionList',
  templates: ['list-collections'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.collectionList' }],
  loader: ({ storefront }) => storefront.collections.all({ limit: 100 }),
  Component: ({ data }) => (
    <section className="wrap stack">
      <h1>{t('collection.all')}</h1>
      <ul className="links">
        {(data ?? []).map((collection) => (
          <li key={collection.id}>
            <Link to={`/collections/${encodeURIComponent(collection.handle)}`}>
              {collection.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ),
});
