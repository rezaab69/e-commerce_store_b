import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  Price,
  RichText,
  s,
} from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** One product with its picture, price and description; nothing until one is picked. */
export const featuredProduct = defineSection({
  type: 'featured-product',
  name: 'sections.featuredProduct.name',
  category: 'products',
  maxPerTemplate: 5,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    product: s.product({ label: 'sections.featuredProduct.settings.product' }),
    showDescription: s.checkbox({
      label: 'sections.featuredProduct.settings.showDescription',
      default: true,
    }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.featuredProduct.name' }],
  async loader({ settings, storefront }) {
    return settings.product === null ? null : storefront.products.get({ id: settings.product });
  },
  Component: ({ settings, data: product }) =>
    product === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width featured-product">
          <div className="media">
            <Image image={product.featuredImage} sizes="(min-width: 48em) 50vw, 100vw" />
          </div>
          <div className="featured-product__details">
            {settings.heading === null ? null : (
              <p className="featured-product__heading" {...editable('heading')}>
                {settings.heading}
              </p>
            )}
            <h2>{product.title}</h2>
            <Price
              className="price"
              price={product.price}
              compareAtPrice={product.compareAtPrice}
              from={product.priceVaries}
            />
            {settings.showDescription ? (
              <RichText html={product.descriptionHtml} className="rte" />
            ) : null}
            <Link to={`/products/${encodeURIComponent(product.handle)}`} className="button">
              {t('product.view')}
            </Link>
          </div>
        </div>
      </section>
    ),
  styles: css`
    .featured-product {
      display: grid;
      gap: 2rem;
      align-items: center;
    }
    .featured-product__details {
      display: grid;
      gap: 1rem;
      justify-items: start;
    }
    .featured-product__details > * {
      margin: 0;
    }
    .featured-product__heading {
      font-weight: 600;
    }
    @media (min-width: 48em) {
      .featured-product {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
});
