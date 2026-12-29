import { css, defineSection, Image, Price, RichText } from '@sb/theme-sdk';

import { BuyForm } from '../client/buy-form.tsx';
import { t } from '../text.ts';

export const productMain = defineSection({
  type: 'product-main',
  name: 'sections.productMain',
  templates: ['product'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.productMain' }],
  loader: async ({ route, storefront }) =>
    route.resource?.type === 'product' ? storefront.products.get({ id: route.resource.id }) : null,
  // Without data a section shows its empty state: a store is never broken by one request.
  Component: ({ data: product }) =>
    product === null ? null : (
      <section className="wrap product">
        <div className="stack">
          {product.images.map((image, index) => (
            <Image
              key={image.id}
              image={image}
              sizes="(min-width: 48em) 50vw, 100vw"
              priority={index === 0}
            />
          ))}
        </div>
        <div className="stack">
          <h1>{product.title}</h1>
          <BuyForm
            variants={product.variants.map((variant) => ({
              id: variant.id,
              title: variant.title,
              available: variant.available,
              price: <Price price={variant.price} compareAtPrice={variant.compareAtPrice} />,
            }))}
            labels={{
              variant: t('product.variant'),
              quantity: t('product.quantity'),
              add: t('product.addToCart'),
              soldOut: t('product.soldOut'),
              added: t('product.added'),
              failed: t('product.failed'),
            }}
          />
          <RichText html={product.descriptionHtml} />
        </div>
      </section>
    ),
  styles: css`
    .product {
      display: grid;
      gap: 2rem;
    }
    @media (min-width: 48em) {
      .product {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
});
