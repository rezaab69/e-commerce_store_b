import { css, defineSection, editable, editableAttributes, Link, s } from '@sb/theme-sdk';

import { forGrid } from '../components/product-card.tsx';
import { ProductDisplay, productDisplay, productLayout } from '../components/product-display.tsx';
import { colorScheme, columns } from '../settings.ts';

/** Products the merchant picks one by one, in their order; nothing until some are picked. */
export const productPicksWith = forGrid((ProductGrid) =>
  defineSection({
    type: 'product-picks',
    name: 'sections.productPicks.name',
    category: 'products',
    maxPerTemplate: 5,
    settings: {
      heading: s.text({ label: 'settings.heading', maxLength: 120 }),
      products: s.productList({ label: 'sections.productPicks.settings.products', max: 16 }),
      buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
      buttonLink: s.link({ label: 'settings.buttonLink' }),
      layout: productLayout,
      columns: columns('4'),
      showVendor: s.checkbox({ label: 'settings.showVendor' }),
      ...productDisplay,
      colorScheme: colorScheme(),
    },
    presets: [
      { name: 'sections.productPicks.name', settings: { heading: 'placeholders.picksHeading' } },
      {
        name: 'presets.picksCarousel',
        settings: {
          heading: 'placeholders.picksHeading',
          layout: 'carousel',
          imageShape: 'portrait',
          colorScheme: 'surface',
        },
      },
    ],
    async loader({ settings, storefront }) {
      return settings.products.length === 0 ? [] : storefront.products.list(settings.products);
    },
    Component: ({ settings, data }) =>
      data === null || data.length === 0 ? null : (
        <section
          className="section"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
        >
          <div className="page-width">
            {settings.heading === null ? null : (
              <div className="section__header">
                <h2 {...editable('heading')}>{settings.heading}</h2>
              </div>
            )}
            <ProductDisplay settings={settings}>
              <ProductGrid
                products={data}
                columns={settings.columns}
                showVendor={settings.showVendor}
              />
            </ProductDisplay>
            {settings.buttonLabel === null || settings.buttonLink === null ? null : (
              <p className="product-picks__more">
                <Link
                  to={settings.buttonLink}
                  className="button button--secondary"
                  setting="buttonLabel"
                >
                  {settings.buttonLabel}
                </Link>
              </p>
            )}
          </div>
        </section>
      ),
    styles: css`
      .product-picks__more {
        margin-block: 2rem 0;
        text-align: center;
      }
    `,
  }),
);
