import { defineSection, hasFilters, readListing, s } from '@sb/theme-sdk';

import { forGrid } from '../components/product-card.tsx';
import { ActiveFilters, ListingFilters, Pagination } from '../components/product-listing.tsx';
import { SearchForm } from '../components/search-form.tsx';
import { columns } from '../settings.ts';
import { t } from '../text.ts';

/**
 * The search page (SFR-005): the form, filled with the words, and their results, filtered,
 * sorted and paged as the address says; relevance first unless the shopper sorts.
 */
export const mainSearchWith = forGrid((ProductGrid) =>
  defineSection({
    type: 'main-search',
    name: 'sections.mainSearch.name',
    templates: ['search'],
    maxPerTemplate: 1,
    settings: {
      count: s.range({ label: 'settings.productsPerPage', min: 4, max: 48, step: 4, default: 24 }),
      columns: columns('4'),
      showVendor: s.checkbox({ label: 'settings.showVendor' }),
      showFilters: s.checkbox({ label: 'settings.showFilters', default: true }),
    },
    presets: [{ name: 'sections.mainSearch.name' }],
    async loader({ settings, route, storefront }) {
      const words = (route.query.q?.[0] ?? '').trim();
      if (words === '') return null;
      const listing = readListing(route);
      const results = await storefront.search.products(words, listing, {
        limit: settings.count,
        facets: settings.showFilters,
      });
      return { words, listing, results };
    },
    Component: ({ settings, data, route }) => (
      <section className="section">
        <div className="page-width listing">
          <h1>{t('search.title')}</h1>
          <SearchForm query={data?.words ?? route.searchParams.q ?? ''} />
          {data === null ? null : data.results.status === 'unavailable' ? (
            <p className="notice" role="status">
              {t('search.unavailable')}
            </p>
          ) : (
            <>
              <p role="status">
                {t('search.results', { count: data.results.total, query: data.words })}
              </p>
              {settings.showFilters ? (
                <ListingFilters
                  route={route}
                  listing={data.listing}
                  facets={data.results.facets}
                  words={data.words}
                />
              ) : null}
              <ActiveFilters route={route} listing={data.listing} />
              {data.results.products.length === 0 ? (
                <p>
                  {hasFilters(data.listing)
                    ? t('listing.noMatch')
                    : t('search.noResults', { query: data.words })}
                </p>
              ) : (
                <ProductGrid
                  products={data.results.products}
                  columns={settings.columns}
                  showVendor={settings.showVendor}
                />
              )}
              <Pagination
                route={route}
                listing={data.listing}
                nextCursor={data.results.nextCursor}
              />
            </>
          )}
        </div>
      </section>
    ),
  }),
);
