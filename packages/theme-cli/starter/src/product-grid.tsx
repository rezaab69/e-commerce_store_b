import { Image, Link, Price, type StorefrontProductSummary } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { t } from './text.ts';

/** Products as every list of them shows them. */
export function ProductGrid({
  products,
}: {
  readonly products: readonly StorefrontProductSummary[];
}): JSX.Element {
  return (
    <ul className="grid">
      {products.map((product) => (
        <li key={product.id}>
          <article className="stack">
            <Image image={product.featuredImage} sizes="(min-width: 64em) 20rem, 50vw" />
            <h3>
              <Link to={`/products/${encodeURIComponent(product.handle)}`}>{product.title}</Link>
            </h3>
            <Price
              price={product.price}
              compareAtPrice={product.compareAtPrice}
              from={product.priceVaries}
            />
            {product.available ? null : <p>{t('product.soldOut')}</p>}
          </article>
        </li>
      ))}
    </ul>
  );
}
