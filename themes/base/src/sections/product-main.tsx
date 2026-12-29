import {
  AppBlock,
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  Form,
  Image,
  Price,
  RichText,
  s,
  type StorefrontProduct,
  type StorefrontVariant,
} from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

import { appBlock } from '../blocks/app.ts';
import { textBlock } from '../blocks/text.ts';
import {
  BuyFields,
  type ClientVariant,
  Gallery,
  type GallerySlide,
  type PickerOption,
  ProductProvider,
  QuantityField,
  VariantPicker,
  VariantPrice,
} from '../client/product-form.tsx';
import { RatingLine } from '../components/stars.tsx';
import { t } from '../text.ts';

const title = defineBlock({ type: 'title', name: 'blocks.title.name', limit: 1 });
const price = defineBlock({ type: 'price', name: 'blocks.price.name', limit: 1 });
const variantPicker = defineBlock({
  type: 'variant-picker',
  name: 'blocks.variantPicker.name',
  limit: 1,
  settings: {
    style: s.segmented({
      label: 'blocks.variantPicker.settings.style',
      options: [
        { value: 'buttons', label: 'blocks.variantPicker.settings.styles.buttons' },
        { value: 'dropdown', label: 'blocks.variantPicker.settings.styles.dropdown' },
      ],
      default: 'buttons',
    }),
  },
});
const quantity = defineBlock({ type: 'quantity', name: 'blocks.quantity.name', limit: 1 });
const buyButtons = defineBlock({
  type: 'buy-buttons',
  name: 'blocks.buyButtons.name',
  limit: 1,
  settings: {
    showBuyNow: s.checkbox({ label: 'blocks.buyButtons.settings.showBuyNow' }),
  },
});
const description = defineBlock({
  type: 'description',
  name: 'blocks.description.name',
  limit: 1,
});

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
function renderedPrices(product: StorefrontProduct): Record<string, ReactNode> {
  const prices: Record<string, ReactNode> = {};
  for (const variant of product.variants) {
    prices[priceKey(variant)] ??= (
      <Price className="price" price={variant.price} compareAtPrice={variant.compareAtPrice} />
    );
  }
  return prices;
}

function pickerOptions(product: StorefrontProduct): PickerOption[] {
  return product.options.map(({ name, values }) => ({
    name,
    values: values.map((value) => ({
      value,
      soldOut: t('product.optionSoldOut', { value }),
      unavailable: t('product.optionUnavailable', { value }),
    })),
  }));
}

function slidesOf(product: StorefrontProduct, firstId: string | null): GallerySlide[] {
  const count = product.images.length;
  return product.images.map((image, index) => ({
    id: image.id,
    image: (
      <Image image={image} sizes="(min-width: 60em) 50vw, 100vw" priority={image.id === firstId} />
    ),
    thumbnail: <Image image={image} sizes="5rem" decorative />,
    label: t('product.showImage', { number: index + 1, count }),
  }));
}

/** Every image of the product, one after the other: no script needed. */
function StackedImages({ product }: { readonly product: StorefrontProduct }): JSX.Element {
  return (
    <ul className="gallery gallery--stacked" aria-label={t('product.gallery')}>
      {product.images.map((image, index) => (
        <li key={image.id} className="media">
          <Image image={image} sizes="(min-width: 60em) 50vw, 100vw" priority={index === 0} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The product page's main section (SFR-003): gallery, title, price, the availability-aware
 * variant picker, quantity, buy buttons and description, as blocks in the merchant's order. The
 * buy form posts to `/cart/add` on the store's host (P4.2.4).
 */
export const productMain = defineSection({
  type: 'product-main',
  name: 'sections.productMain.name',
  templates: ['product'],
  maxPerTemplate: 1,
  blocks: [title, price, variantPicker, quantity, buyButtons, description, textBlock, appBlock],
  maxBlocks: 12,
  settings: {
    galleryLayout: s.select({
      label: 'sections.productMain.settings.galleryLayout',
      options: [
        { value: 'thumbnails', label: 'sections.productMain.settings.layouts.thumbnails' },
        { value: 'stacked', label: 'sections.productMain.settings.layouts.stacked' },
      ],
      default: 'thumbnails',
    }),
    showVendor: s.checkbox({ label: 'settings.showVendor', default: true }),
  },
  presets: [
    {
      name: 'sections.productMain.name',
      blocks: [
        { type: 'title' },
        { type: 'price' },
        { type: 'variant-picker' },
        { type: 'quantity' },
        { type: 'buy-buttons' },
        { type: 'description' },
      ],
    },
  ],
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'product') return null;
    return storefront.products.get({ id: route.resource.id });
  },
  Component: ({ section, settings, blocks, data: product }) => {
    if (product === null) return null;
    // The API answers a product with at least one variant.
    const [first, ...others] = product.variants;
    if (first === undefined) return null;
    const initial = product.variants.find(({ available }) => available) ?? first;
    const firstMedia = initial.imageId ?? product.images[0]?.id ?? null;
    const formId = `product-form-${section.id}`;
    return (
      <section className="section product">
        <ProductProvider
          variants={[clientVariant(first), ...others.map(clientVariant)]}
          initialVariantId={initial.id}
          initialMediaId={firstMedia}
          formId={formId}
        >
          <div className="page-width product__layout">
            <div className="product__media">
              {product.images.length === 0 ? null : settings.galleryLayout === 'stacked' ? (
                <StackedImages product={product} />
              ) : (
                <Gallery slides={slidesOf(product, firstMedia)} label={t('product.gallery')} />
              )}
            </div>
            <div className="product__info">
              {blocks.map((block) => {
                switch (block.type) {
                  case 'title':
                    return (
                      <Block key={block.id} block={block} className="product__title">
                        {settings.showVendor && product.vendor !== null ? (
                          <p className="product__vendor">{product.vendor}</p>
                        ) : null}
                        <h1>{product.title}</h1>
                        <RatingLine rating={product.rating} />
                      </Block>
                    );
                  case 'price':
                    return (
                      <Block key={block.id} block={block}>
                        <VariantPrice prices={renderedPrices(product)} />
                      </Block>
                    );
                  case 'variant-picker':
                    return product.options.length === 0 ? null : (
                      <Block key={block.id} block={block}>
                        <VariantPicker
                          options={pickerOptions(product)}
                          style={block.settings.style}
                          soldOutLabel={t('product.soldOut')}
                        />
                      </Block>
                    );
                  case 'quantity':
                    return (
                      <Block key={block.id} block={block}>
                        <QuantityField
                          label={t('product.quantity')}
                          decrease={t('product.decreaseQuantity')}
                          increase={t('product.increaseQuantity')}
                        />
                      </Block>
                    );
                  case 'buy-buttons':
                    return (
                      <Block key={block.id} block={block}>
                        <Form action="/cart/add" method="post" id={formId}>
                          {/* For a form sent before the page's script runs (cart.ts). */}
                          <input type="hidden" name="product" value={product.id} />
                          <input type="hidden" name="shown" value={initial.id} />
                          <noscript>
                            <div className="field">
                              <label className="field__label" htmlFor={`${formId}-variant`}>
                                {t('product.variant')}
                              </label>
                              <select
                                className="select"
                                id={`${formId}-variant`}
                                name="id"
                                defaultValue={initial.id}
                              >
                                {product.variants.map((variant) => (
                                  <option
                                    key={variant.id}
                                    value={variant.id}
                                    disabled={!variant.available}
                                  >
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
                            buyNowLabel={block.settings.showBuyNow ? t('product.buyNow') : null}
                          />
                        </Form>
                      </Block>
                    );
                  case 'description':
                    return (
                      <Block key={block.id} block={block}>
                        <RichText html={product.descriptionHtml} className="rte" />
                      </Block>
                    );
                  case 'text':
                    return (
                      <Block key={block.id} block={block}>
                        {block.settings.heading === null ? null : (
                          <h2 className="h4" {...editable('heading')}>
                            {block.settings.heading}
                          </h2>
                        )}
                        <RichText html={block.settings.body} className="rte" setting="body" />
                      </Block>
                    );
                  case 'app':
                    return (
                      <Block key={block.id} block={block}>
                        <AppBlock block={block.settings.block} />
                      </Block>
                    );
                }
              })}
            </div>
          </div>
        </ProductProvider>
      </section>
    );
  },
  styles: css`
    .product__layout {
      display: grid;
      gap: 2rem;
    }
    @media (min-width: 60em) {
      .product__layout {
        grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
        gap: 3rem;
        align-items: start;
      }
      .product__media {
        position: sticky;
        inset-block-start: 5rem;
      }
    }
    .product__info {
      display: grid;
      gap: 1.25rem;
      align-content: start;
    }
    .product__title h1 {
      margin: 0;
    }
    .product__vendor {
      margin-block-end: 0.25rem;
      font-size: 0.875rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .product__price {
      font-size: 1.25rem;
    }
    .gallery {
      display: grid;
      gap: 0.75rem;
    }
    .gallery--stacked {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .gallery__thumbnails {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .gallery__thumbnail {
      display: block;
      inline-size: 4.5rem;
      padding: 0;
      border: 2px solid transparent;
      cursor: pointer;
    }
    .gallery__thumbnail[aria-pressed='true'] {
      border-color: var(--c-fg);
    }
    .picker {
      display: grid;
      gap: 1rem;
    }
    .picker__group {
      margin: 0;
      padding: 0;
      border: 0;
    }
    .picker__group legend {
      margin-block-end: 0.5rem;
      padding: 0;
    }
    .picker__values {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .picker__value {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
      padding-inline: 1rem;
      border: 1px solid var(--c-border);
      border-radius: var(--radius);
      cursor: pointer;
    }
    .picker__value input {
      position: absolute;
      inset: 0;
      margin: 0;
      opacity: 0;
      cursor: inherit;
    }
    .picker__value:has(input:checked) {
      border-color: var(--c-fg);
      background-color: var(--c-fg);
      color: var(--c-bg);
    }
    .picker__value:has(input:focus-visible) {
      outline: 2px solid var(--c-fg);
      outline-offset: 2px;
    }
    .picker__value[data-state='sold-out'] > span:first-of-type {
      text-decoration: line-through;
    }
    .picker__value[data-state='unavailable'] {
      border-style: dashed;
      cursor: not-allowed;
      opacity: 0.6;
    }
    .buy-buttons {
      display: grid;
      gap: 0.75rem;
    }
  `,
});
