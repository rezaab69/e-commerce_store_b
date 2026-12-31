// What a product page is made of, for the themes that lay it out themselves (P5-WP10): the product as
// the browser's part needs it, its prices rendered here, and the form that buys it.
import { Form, Price, type StorefrontProduct, type StorefrontVariant } from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

import {
  BuyFields,
  type ClientVariant,
  type ClientVariants,
  type PickerOption,
} from '../client/product-form.tsx';
import { t } from '../text.ts';

/** Variants with the same price and former price share a key, so their price renders once. */
function priceKey(variant: StorefrontVariant): string {
  const former = variant.compareAtPrice;
  return [
    variant.price.currency,
    variant.price.amount,
    former === null ? '' : `${former.currency}${String(former.amount)}`,
  ].join(':');
}

function clientVariant(variant: StorefrontVariant): ClientVariant {
  return {
    id: variant.id,
    options: variant.options,
    available: variant.available,
    imageId: variant.imageId,
    priceKey: priceKey(variant),
  };
}

/** Each distinct price once, rendered here by the SDK's `Price`. */
export function renderedPrices(product: StorefrontProduct): Record<string, ReactNode> {
  const prices: Record<string, ReactNode> = {};
  for (const variant of product.variants) {
    prices[priceKey(variant)] ??= (
      <Price className="price" price={variant.price} compareAtPrice={variant.compareAtPrice} />
    );
  }
  return prices;
}

export function pickerOptions(product: StorefrontProduct): PickerOption[] {
  return product.options.map(({ name, values }) => ({
    name,
    values: values.map((value) => ({
      value,
      soldOut: t('product.optionSoldOut', { value }),
      unavailable: t('product.optionUnavailable', { value }),
    })),
  }));
}

/** Every variant for the browser; the API answers a product with at least one. */
export function clientVariants(product: StorefrontProduct): ClientVariants | null {
  const [first, ...others] = product.variants;
  return first === undefined ? null : [clientVariant(first), ...others.map(clientVariant)];
}

/** The variant a page starts with: the first that can be bought, or the first of all. */
export function firstForSale({ variants }: StorefrontProduct): StorefrontVariant | null {
  return variants.find(({ available }) => available) ?? variants[0] ?? null;
}

/**
 * The form that puts the product into the cart. Without JavaScript it lists the variants itself; the
 * fields of the picker and the quantity name it by its `id`, wherever they stand on the page.
 */
export function BuyForm({
  product,
  initial,
  formId,
  showBuyNow,
}: {
  readonly product: StorefrontProduct;
  readonly initial: StorefrontVariant;
  readonly formId: string;
  readonly showBuyNow: boolean;
}): JSX.Element {
  return (
    <Form action="/cart/add" method="post" id={formId}>
      {/* For a form sent before the page's script runs (cart.ts). */}
      <input type="hidden" name="product" value={product.id} />
      <input type="hidden" name="shown" value={initial.id} />
      <noscript>
        <div className="field">
          <label className="field__label" htmlFor={`${formId}-variant`}>
            {t('product.variant')}
          </label>
          <select className="select" id={`${formId}-variant`} name="id" defaultValue={initial.id}>
            {product.variants.map((variant) => (
              <option key={variant.id} value={variant.id} disabled={!variant.available}>
                {variant.available
                  ? variant.title
                  : t('product.optionSoldOut', { value: variant.title })}
              </option>
            ))}
          </select>
        </div>
      </noscript>
      <BuyFields
        addLabel={t('product.addToCart')}
        soldOutLabel={t('product.soldOut')}
        addingLabel={t('product.adding')}
        failedLabel={t('cart.failed')}
        buyNowLabel={showBuyNow ? t('product.buyNow') : null}
      />
    </Form>
  );
}
