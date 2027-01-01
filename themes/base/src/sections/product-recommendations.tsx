import { defineSection, editable, editableAttributes, s } from '@sb/theme-sdk';

import { forGrid } from '../components/product-card.tsx';
import { ProductDisplay, productDisplay, productLayout } from '../components/product-display.tsx';
import { colorScheme, columns } from '../settings.ts';
import { t } from '../text.ts';

/** Products related to the page's product; nothing when there are none. */
export const productRecommendationsWith = forGrid((ProductGrid) =>
  defineSection({
    type: 'product-recommendations',
    name: 'sections.productRecommendations.name',
    category: 'products',
    templates: ['product'],
    maxPerTemplate: 1,
    settings: {
      heading: s.text({ label: 'settings.heading', maxLength: 120 }),
      count: s.range({ label: 'settings.productCount', min: 2, max: 12, step: 1, default: 4 }),
      layout: productLayout,
      columns: columns('4'),
      ...productDisplay,
      colorScheme: colorScheme(),
    },
    presets: [{ name: 'sections.productRecommendations.name' }],
    async loader({ settings, route, storefront }) {
      if (route.resource?.type !== 'product') return [];
      return storefront.products.recommendations(route.resource.id, { limit: settings.count });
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
              <h2 {...editable('heading')}>{settings.heading ?? t('product.recommendations')}</h2>
            </div>
            <ProductDisplay settings={settings}>
              <ProductGrid products={data} columns={settings.columns} />
            </ProductDisplay>
          </div>
        </section>
      ),
  }),
);
