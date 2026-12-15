import { defineSection, s } from '@sb/theme-sdk';

import { ProductGrid } from '../components/product-card.tsx';
import { columns } from '../settings.ts';
import { t } from '../text.ts';

/**
 * The collection page's products, in the collection's order. Filters, sorting and further pages
 * come with storefront search (P3-WP7).
 */
export const collectionProducts = defineSection({
  type: 'collection-products',
  name: 'sections.collectionProducts.name',
  templates: ['collection'],
  maxPerTemplate: 1,
  settings: {
    count: s.range({ label: 'settings.productCount', min: 4, max: 48, step: 4, default: 24 }),
    columns: columns('4'),
    showVendor: s.checkbox({ label: 'settings.showVendor' }),
  },
  presets: [{ name: 'sections.collectionProducts.name' }],
  async loader({ settings, route, storefront }) {
    if (route.resource?.type !== 'collection') return [];
    return storefront.collections.products(route.resource.id, { limit: settings.count });
  },
  Component: ({ settings, data }) => (
    <section className="section">
      <div className="page-width">
        {data === null || data.length === 0 ? (
          <p>{t('collection.empty')}</p>
        ) : (
          <ProductGrid
            products={data}
            columns={settings.columns}
            showVendor={settings.showVendor}
          />
        )}
      </div>
    </section>
  ),
});
