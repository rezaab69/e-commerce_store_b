// A piece as lists show it (P5-WP10): a tall picture that turns to the next one under a mouse, its
// colors, the heart that saves it, and its sizes to choose from without leaving the list.
import { PlusIcon, type ProductGridProps, RatingLine } from '@sb/theme-base/kit';
import { Image, Link, Price, type StorefrontProductSummary, themeSettings } from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

import { QuickAdd, type QuickAddLabels } from '../client/quick-add.tsx';
import { WishButton } from '../client/wishlist.tsx';
import type { WishedPiece } from '../client/wishlist-store.ts';
import { isColorOption, isSizeOption, swatchOf } from '../colors.ts';
import type { settings } from '../global-settings.ts';
import { t } from '../text.ts';
import { ownSwatches, Swatch } from './swatch.tsx';

/** Dots shown of a piece's colors; the rest is a number. */
const DOTS_MAX = 5;

export const productPath = (handle: string): string => `/products/${encodeURIComponent(handle)}`;

/** What the wish list keeps of a piece. */
export function wishedPiece(
  product: Pick<StorefrontProductSummary, 'id' | 'title' | 'handle' | 'featuredImage'>,
): WishedPiece {
  return {
    id: product.id,
    title: product.title,
    href: productPath(product.handle),
    // The narrowest version there is.
    image: product.featuredImage?.sizes[0]?.url ?? null,
  };
}

/** Whether the pieces of a page have a heart. */
export const hasWishlist = (): boolean => themeSettings<typeof settings>().wishlist !== false;

const quickAddLabels = (): QuickAddLabels => ({
  add: t('product.addToCart'),
  adding: t('product.adding'),
  soldOut: t('product.soldOut'),
  close: t('general.close'),
  details: t('product.view'),
  failed: t('cart.failed'),
});

/** The price as a card says it. */
function CardPrice({ product }: { readonly product: StorefrontProductSummary }): JSX.Element {
  return (
    <Price
      className="price"
      price={product.price}
      compareAtPrice={product.compareAtPrice}
      from={product.priceVaries}
    />
  );
}

/**
 * The button that puts a piece into the cart from where it is listed. A piece whose price depends on
 * the choice, or whose choices the list does not have, is chosen on its own page.
 */
export function QuickAddButton({
  product,
  children,
  className,
  name,
}: {
  readonly product: StorefrontProductSummary;
  readonly children: ReactNode;
  readonly className: string;
  /** What assistive technology calls the button; it has the words the button shows. */
  readonly name?: string;
}): JSX.Element | null {
  if (!product.available) return null;
  const canAdd = product.variants.length > 0 && !product.priceVaries;
  const link = (
    <Link
      to={productPath(product.handle)}
      className={className}
      aria-label={
        name ?? t(canAdd ? 'card.quickAddTo' : 'card.chooseFor', { title: product.title })
      }
    >
      {children}
    </Link>
  );
  if (!canAdd) return link;
  const own = ownSwatches();
  return (
    <QuickAdd
      link={link}
      href={productPath(product.handle)}
      title={product.title}
      picture={
        <div className="media">
          <Image image={product.featuredImage} sizes="(min-width: 48em) 20rem, 40vw" decorative />
        </div>
      }
      price={<CardPrice product={product} />}
      options={product.options.map(({ name, values }) => ({
        name,
        values: values.map((value) =>
          isColorOption(name) && swatchOf(value, own) !== null
            ? { value, swatch: <Swatch name={value} own={own} /> }
            : { value },
        ),
        choose: t(isSizeOption(name) ? 'card.chooseSize' : 'card.choose', { option: name }),
      }))}
      variants={product.variants}
      labels={quickAddLabels()}
    />
  );
}

function Colors({ product }: { readonly product: StorefrontProductSummary }): JSX.Element | null {
  const colors = product.options.find(({ name }) => isColorOption(name))?.values ?? [];
  if (colors.length < 2) return null;
  const own = ownSwatches();
  const count = t('card.colors', { count: colors.length });
  // Dots only when every color shown is known: one missing would be a color nobody hears of.
  const shown = colors.slice(0, DOTS_MAX);
  if (shown.some((name) => swatchOf(name, own) === null)) {
    return <p className="piece__colors">{count}</p>;
  }
  return (
    <p className="piece__colors">
      {shown.map((name) => (
        <Swatch key={name} name={name} own={own} />
      ))}
      {colors.length > DOTS_MAX ? (
        <span aria-hidden="true">{t('card.more', { count: colors.length - DOTS_MAX })}</span>
      ) : null}
      <span className="visually-hidden">{count}</span>
    </p>
  );
}

function PieceCard({
  product,
  sizes,
  showVendor = false,
}: {
  readonly product: StorefrontProductSummary;
  /** How wide the card is shown, for its images' `sizes`. */
  readonly sizes: string;
  readonly showVendor?: boolean;
}): JSX.Element {
  const { quickAdd, cardShape } = themeSettings<typeof settings>();
  const isOnSale =
    product.compareAtPrice !== null && product.compareAtPrice.amount > product.price.amount;
  const badge = product.available ? (isOnSale ? 'product.sale' : null) : 'product.soldOut';
  return (
    <article
      className="card piece"
      data-shape={cardShape ?? 'tall'}
      data-sold-out={product.available ? undefined : ''}
    >
      <div className="media piece__media">
        <Image image={product.featuredImage} sizes={sizes} />
        {product.secondImage === null ? null : (
          <Image image={product.secondImage} sizes={sizes} decorative className="piece__second" />
        )}
      </div>
      <div className="piece__words">
        {showVendor && product.vendor !== null ? (
          <p className="card__vendor">{product.vendor}</p>
        ) : null}
        <h3 className="card__title">
          <Link to={productPath(product.handle)} className="card__link">
            {product.title}
          </Link>
        </h3>
        <CardPrice product={product} />
        <RatingLine rating={product.rating} />
        <Colors product={product} />
      </div>
      <div className="piece__top">
        {badge === null ? null : <span className="piece__badge">{t(badge)}</span>}
        {hasWishlist() ? (
          <WishButton
            piece={wishedPiece(product)}
            label={t('wishlist.save', { title: product.title })}
          />
        ) : null}
      </div>
      {quickAdd === false ? null : (
        <div className="piece__buy">
          <QuickAddButton product={product} className="piece__add">
            <PlusIcon />
            <span>
              {t(
                product.priceVaries || product.variants.length === 0
                  ? 'card.view'
                  : 'card.quickAdd',
              )}
            </span>
          </QuickAddButton>
        </div>
      )}
    </article>
  );
}

/** Pieces in a grid of `columns` on wide screens and two on narrow ones. */
export function PieceGrid({
  products,
  columns,
  showVendor = false,
}: ProductGridProps): JSX.Element {
  const sizes = `(min-width: 48em) calc(100vw / ${columns}), 50vw`;
  return (
    <ul className="grid" data-columns={columns}>
      {products.map((product) => (
        <li key={product.id}>
          <PieceCard product={product} sizes={sizes} showVendor={showVendor} />
        </li>
      ))}
    </ul>
  );
}

/** The same in a row that scrolls sideways. */
export function PieceRow({
  products,
  showVendor = false,
}: {
  readonly products: readonly StorefrontProductSummary[];
  readonly showVendor?: boolean;
}): JSX.Element {
  return (
    <ul className="rail__items">
      {products.map((product) => (
        <li key={product.id}>
          <PieceCard
            product={product}
            sizes="(min-width: 60em) 23vw, (min-width: 48em) 32vw, 62vw"
            showVendor={showVendor}
          />
        </li>
      ))}
    </ul>
  );
}
