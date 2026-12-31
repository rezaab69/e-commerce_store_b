// A product as lists show it: its image, title, vendor and price, and whether it is on sale or
// sold out. The whole card is the link's target; the title is its text.
import { Image, Link, Price, type StorefrontProductSummary } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { t } from '../text.ts';
import { RatingLine } from './stars.tsx';

interface ProductCardProps {
  readonly product: StorefrontProductSummary;
  /** How wide the card is shown, for its image's `sizes`. */
  readonly sizes: string;
  readonly showVendor?: boolean;
}

function ProductCard({ product, sizes, showVendor = false }: ProductCardProps): JSX.Element {
  const onSale =
    product.compareAtPrice !== null && product.compareAtPrice.amount > product.price.amount;
  return (
    <article className="card">
      <div className="media">
        <Image image={product.featuredImage} sizes={sizes} />
      </div>
      {showVendor && product.vendor !== null ? (
        <p className="card__vendor">{product.vendor}</p>
      ) : null}
      <h3 className="card__title">
        <Link to={`/products/${encodeURIComponent(product.handle)}`} className="card__link">
          {product.title}
        </Link>
      </h3>
      <RatingLine rating={product.rating} />
      <div className="card__meta">
        <Price
          className="price"
          price={product.price}
          compareAtPrice={product.compareAtPrice}
          from={product.priceVaries}
        />
        {product.available ? null : <span className="badge">{t('product.soldOut')}</span>}
        {product.available && onSale ? <span className="badge">{t('product.sale')}</span> : null}
      </div>
    </article>
  );
}

export interface ProductGridProps {
  readonly products: readonly StorefrontProductSummary[];
  /** How many beside each other on wide screens. */
  readonly columns: string;
  readonly showVendor?: boolean;
}

/** How a theme shows a list of products; the sections that have one take it (`*With`). */
export type ProductGridComponent = (props: ProductGridProps) => JSX.Element;

/** A section that lists products, made for a theme's own grid. */
export const forGrid = <Section,>(
  make: (Grid: ProductGridComponent) => Section,
): ((Grid: ProductGridComponent) => Section) => make;

/** Product cards in a grid of `columns` on wide screens and two on narrow ones. */
export function ProductGrid({
  products,
  columns,
  showVendor = false,
}: ProductGridProps): JSX.Element {
  const sizes = `(min-width: 48em) calc(100vw / ${columns}), 50vw`;
  return (
    <ul className="grid" data-columns={columns}>
      {products.map((product) => (
        <li key={product.id}>
          <ProductCard product={product} sizes={sizes} showVendor={showVendor} />
        </li>
      ))}
    </ul>
  );
}
