// `Money` and `Price` (storefront §3.2, §14 Localization): amounts formatted for the store's locale
// from integer minor units, through the shared formatters. Themes never format money themselves.
import type { Money as MoneyValue } from '@sb/core';
import type { CSSProperties, JSX } from 'react';

import { renderContext } from './context.ts';

/** Hides text visually and keeps it for assistive technology. */
const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

export interface MoneyProps {
  readonly value: MoneyValue;
  readonly className?: string;
}

/** An amount as `Money` shows it, as text: for a message, or a name that holds a price. */
export function formatMoney(value: MoneyValue): string {
  return renderContext().formatters.money(value);
}

export function Money({ value, className }: MoneyProps): JSX.Element {
  return (
    <span {...(className === undefined ? {} : { className })}>
      {renderContext().formatters.money(value)}
    </span>
  );
}

export interface PriceProps {
  readonly price: MoneyValue;
  /** Shown struck through when it is above the price. */
  readonly compareAtPrice?: MoneyValue | null;
  /** The lowest of several prices, as a product whose variants' prices differ shows it. */
  readonly from?: boolean;
  readonly className?: string;
}

/**
 * A price, and the price it replaces when it is on sale. Each amount is named for assistive
 * technology, which does not announce struck-through text.
 */
export function Price({
  price,
  compareAtPrice = null,
  from = false,
  className,
}: PriceProps): JSX.Element {
  const { formatters, labels } = renderContext();
  const amount = (value: MoneyValue) =>
    from ? labels.priceFrom(formatters.money(value)) : formatters.money(value);
  const onSale =
    compareAtPrice !== null &&
    compareAtPrice.currency === price.currency &&
    compareAtPrice.amount > price.amount;
  return (
    <span
      {...(className === undefined ? {} : { className })}
      data-sb-on-sale={onSale ? '' : undefined}
    >
      {onSale ? (
        <>
          <span style={VISUALLY_HIDDEN}>{labels.salePrice}</span>
          <span>{amount(price)}</span> <span style={VISUALLY_HIDDEN}>{labels.regularPrice}</span>
          <s>{formatters.money(compareAtPrice)}</s>
        </>
      ) : (
        <span>{amount(price)}</span>
      )}
    </span>
  );
}
