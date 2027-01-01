import { defineSection, hasFilters, readListing, s, withoutFilters } from '@sb/theme-sdk';

import { forGrid } from '../components/product-card.tsx';
import { ProductDisplay, productDisplay } from '../components/product-display.tsx';
import { ActiveFilters, ListingFilters, Pagination } from '../components/product-listing.tsx';
import { columns } from '../settings.ts';
import { t } from '../text.ts';

/**
 * The collection page's products (SFR-004): sorted, filtered by its facets and paged as the
 * address says. While filters cannot be applied (the search engine is unavailable) the collection
 * shows every product in its own order, from the database, and says so.
 */
export const collectionProductsWith = forGrid((ProductGrid) =>
  defineSection({
    type: 'collection-products',
    name: 'sections.collectionProducts.name',
    templates: ['collection'],
    maxPerTemplate: 1,
    settings: {
      count: s.range({ label: 'settings.productsPerPage', min: 4, max: 48, step: 4, default: 24 }),
      columns: columns('4'),
      showVendor: s.checkbox({ label: 'settings.showVendor' }),
      showFilters: s.checkbox({ label: 'settings.showFilters', default: true }),
      ...productDisplay,
    },
    presets: [{ name: 'sections.collectionProducts.name' }],
    async loader({ settings, route, storefront }) {
      if (route.resource?.type !== 'collection') return null;
      const listing = readListing(route);
      const page = await storefront.collections.listing(route.resource.id, listing, {
        limit: settings.count,
        facets: settings.showFilters,
      });
      if (page === null) return null;
      // While filters cannot be applied, the page shows the collection without them.
      return { page, listing: page.filtersUnavailable ? withoutFilters(listing) : listing };
    },
    Component: ({ settings, data, route }) => (
      <section className="section">
        <div className="page-width listing">
          {data === null ? (
            <p>{t('collection.empty')}</p>
          ) : (
            <>
              {data.page.filtersUnavailable ? (
                <p className="notice" role="status">
                  {t('listing.filtersUnavailable')}
                </p>
              ) : null}
              {settings.showFilters ? (
                <ListingFilters route={route} listing={data.listing} facets={data.page.facets} />
              ) : null}
              <ActiveFilters route={route} listing={data.listing} />
              {data.page.products.length === 0 ? (
                <p>{t(hasFilters(data.listing) ? 'listing.noMatch' : 'collection.empty')}</p>
              ) : (
                <ProductDisplay settings={settings}>
                  <ProductGrid
                    products={data.page.products}
                    columns={settings.columns}
                    showVendor={settings.showVendor}
                  />
                </ProductDisplay>
              )}
              <Pagination route={route} listing={data.listing} nextCursor={data.page.nextCursor} />
            </>
          )}
        </div>
      </section>
    ),
  }),
);
