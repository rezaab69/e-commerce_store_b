// The page of a piece (P5-WP10): its pictures large, colors as dots, a size guide that finds the shopper's
// size, the heart, and what they want to know before they buy behind headings of its own.
import {
  appBlock,
  BuyForm,
  clientVariants,
  firstForSale,
  pickerOptions,
  RatingLine,
  renderedPrices,
  textBlock,
} from '@sb/theme-base/kit';
import {
  ProductProvider,
  QuantityField,
  VariantPicker,
  VariantPrice,
} from '@sb/theme-base/kit/client';
import {
  AppBlock,
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  Image,
  RichText,
  type RichTextHtml,
  s,
  type StorefrontProduct,
} from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

import { LookGallery, type LookPicture } from '../client/look-gallery.tsx';
import { SizeGuide, type SizeGuideLabels } from '../client/size-guide.tsx';
import { StickyBuy } from '../client/sticky-buy.tsx';
import { WishButton } from '../client/wishlist.tsx';
import { isColorOption, isSizeOption, swatchOf } from '../colors.ts';
import { chartOf, factsOf } from '../components/facts.ts';
import { hasWishlist, wishedPiece } from '../components/piece-card.tsx';
import { ownSwatches, Swatch } from '../components/swatch.tsx';
import type { LengthUnit, SizeChart } from '../size-chart.ts';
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
    sizeChart: s.textarea({
      label: 'blocks.variantPicker.settings.sizeChart',
      info: 'blocks.variantPicker.settings.sizeChartInfo',
      maxLength: 3_000,
    }),
    sizeUnit: s.segmented({
      label: 'blocks.variantPicker.settings.sizeUnit',
      options: [
        { value: 'cm', label: 'sizeGuide.units.cm' },
        { value: 'in', label: 'sizeGuide.units.in' },
      ],
      default: 'cm',
    }),
    sizeHelp: s.richtext({ label: 'blocks.variantPicker.settings.sizeHelp', maxLength: 2_000 }),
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
const perks = defineBlock({
  type: 'perks',
  name: 'blocks.perks.name',
  limit: 1,
  settings: {
    perks: s.textarea({
      label: 'blocks.perks.settings.perks',
      info: 'blocks.perks.settings.perksInfo',
      maxLength: 400,
    }),
  },
});
const description = defineBlock({ type: 'description', name: 'blocks.description.name', limit: 1 });
const facts = defineBlock({
  type: 'facts',
  name: 'blocks.facts.name',
  limit: 1,
  settings: {
    heading: s.text({
      label: 'settings.heading',
      info: 'blocks.facts.settings.headingInfo',
      maxLength: 120,
    }),
  },
});

function picturesOf(product: StorefrontProduct, firstId: string | null): LookPicture[] {
  const count = product.images.length;
  return product.images.map((image, index) => ({
    id: image.id,
    image: (
      <Image image={image} sizes="(min-width: 60em) 30vw, 88vw" priority={image.id === firstId} />
    ),
    large: <Image image={image} sizes="100vw" />,
    label: t('product.enlarge', { number: index + 1, count }),
    place: t('product.place', { number: index + 1, count }),
  }));
}

/** The picker's values, colors with what they look like: a dot, or the variant's own picture. */
function optionsWithSwatches(product: StorefrontProduct): ReturnType<typeof pickerOptions> {
  const own = ownSwatches();
  return pickerOptions(product).map((option, index) => {
    if (!isColorOption(option.name)) return option;
    const swatches = option.values.map(({ value }) => {
      if (swatchOf(value, own) !== null) return <Swatch key={value} name={value} own={own} />;
      const variant = product.variants.find(
        ({ options, imageId }) => options[index] === value && imageId !== null,
      );
      const image = product.images.find(({ id }) => id === variant?.imageId);
      return image === undefined ? null : (
        <span key={value} className="swatch">
          <Image image={image} sizes="2.5rem" decorative />
        </span>
      );
    });
    // All or none: a name among dots would look like something else than a color.
    return swatches.includes(null)
      ? option
      : {
          ...option,
          values: option.values.map((value, at) => ({ ...value, swatch: swatches[at] })),
        };
  });
}

function sizeGuideLabels({ rows }: SizeChart): SizeGuideLabels {
  const each = (key: 'sizeGuide.fits' | 'sizeGuide.choose') =>
    Object.fromEntries(rows.map(({ size }) => [size, t(key, { size })]));
  return {
    open: t('sizeGuide.title'),
    close: t('general.close'),
    unit: t('sizeGuide.unit'),
    units: { cm: t('sizeGuide.units.cm'), in: t('sizeGuide.units.in') },
    find: t('sizeGuide.find'),
    findHelp: t('sizeGuide.findHelp'),
    fits: each('sizeGuide.fits'),
    none: t('sizeGuide.none'),
    choose: each('sizeGuide.choose'),
  };
}

function Guide({
  product,
  text,
  unit,
  help,
}: {
  readonly product: StorefrontProduct;
  readonly text: string | null;
  readonly unit: LengthUnit;
  readonly help: RichTextHtml | null;
}): JSX.Element | null {
  const sizeOption = product.options.findIndex(({ name }) => isSizeOption(name));
  // A bag has no size to look up, but one a merchant gave a chart of its own does.
  const chart = chartOf(product, sizeOption === -1 ? null : text);
  return chart === null ? null : (
    <div className="product__guide">
      <SizeGuide
        chart={chart}
        chartUnit={unit}
        sizeOption={sizeOption === -1 ? null : sizeOption}
        labels={sizeGuideLabels(chart)}
      >
        <RichText html={help} className="rte size-guide__help" />
      </SizeGuide>
    </div>
  );
}

/** A heading that unfolds what it is about. */
function Fold({
  heading,
  open = false,
  setting,
  children,
}: {
  readonly heading: string;
  readonly open?: boolean;
  readonly setting?: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <details className="fold" open={open}>
      <summary>
        <h2 className="fold__heading" {...(setting === undefined ? {} : editable(setting))}>
          {heading}
        </h2>
      </summary>
      <div className="fold__content">{children}</div>
    </details>
  );
}

/** One in each line, without the empty ones. */
const linesOf = (text: string | null): string[] =>
  (text ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');

export const productMain = defineSection({
  type: 'product-main',
  name: 'sections.productMain.name',
  templates: ['product'],
  maxPerTemplate: 1,
  blocks: [
    title,
    price,
    variantPicker,
    quantity,
    buyButtons,
    perks,
    description,
    facts,
    textBlock,
    appBlock,
  ],
  maxBlocks: 14,
  settings: {
    galleryLayout: s.segmented({
      label: 'sections.productMain.settings.galleryLayout',
      options: [
        { value: 'mosaic', label: 'sections.productMain.settings.layouts.mosaic' },
        { value: 'column', label: 'sections.productMain.settings.layouts.column' },
      ],
      default: 'mosaic',
    }),
    showVendor: s.checkbox({ label: 'settings.showVendor' }),
    stickyBuy: s.checkbox({
      label: 'sections.productMain.settings.stickyBuy',
      info: 'sections.productMain.settings.stickyBuyInfo',
      default: true,
    }),
  },
  presets: [
    {
      name: 'sections.productMain.name',
      blocks: [
        { type: 'title' },
        { type: 'price' },
        { type: 'variant-picker' },
        { type: 'buy-buttons' },
        { type: 'perks' },
        { type: 'description' },
        { type: 'facts' },
        { type: 'text' },
      ],
    },
  ],
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'product') return null;
    return storefront.products.get({ id: route.resource.id });
  },
  Component: ({ section, settings, blocks, data: product }) => {
    if (product === null) return null;
    const variants = clientVariants(product);
    const initial = firstForSale(product);
    if (variants === null || initial === null) return null;
    const firstMedia = initial.imageId ?? product.images[0]?.id ?? null;
    const formId = `product-form-${section.id}`;
    const prices = renderedPrices(product);
    return (
      <section className="section product">
        <ProductProvider
          variants={variants}
          initialVariantId={initial.id}
          initialMediaId={firstMedia}
          formId={formId}
        >
          <div className="page-width product__layout">
            <div className="product__media">
              <LookGallery
                pictures={picturesOf(product, firstMedia)}
                layout={settings.galleryLayout}
                labels={{
                  gallery: t('product.gallery'),
                  close: t('general.close'),
                  previous: t('rail.previous'),
                  next: t('rail.next'),
                }}
              />
            </div>
            <div className="product__info">
              {blocks.map((block) => {
                switch (block.type) {
                  case 'title':
                    return (
                      <Block key={block.id} block={block} className="product__title">
                        {settings.showVendor && product.vendor !== null ? (
                          <p className="kicker">{product.vendor}</p>
                        ) : null}
                        <h1>{product.title}</h1>
                        <RatingLine rating={product.rating} />
                      </Block>
                    );
                  case 'price':
                    return (
                      <Block key={block.id} block={block}>
                        <VariantPrice prices={prices} />
                      </Block>
                    );
                  case 'variant-picker': {
                    const { style, sizeChart, sizeUnit, sizeHelp } = block.settings;
                    return (
                      <Block key={block.id} block={block} className="product__choices">
                        {product.options.length === 0 ? null : (
                          <VariantPicker
                            options={optionsWithSwatches(product)}
                            style={style}
                            soldOutLabel={t('product.soldOut')}
                            showChosen
                          />
                        )}
                        <Guide product={product} text={sizeChart} unit={sizeUnit} help={sizeHelp} />
                      </Block>
                    );
                  }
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
                      <Block key={block.id} block={block} className="product__buy">
                        <BuyForm
                          product={product}
                          initial={initial}
                          formId={formId}
                          showBuyNow={block.settings.showBuyNow}
                        />
                        {hasWishlist() ? (
                          <WishButton
                            piece={wishedPiece(product)}
                            label={t('wishlist.save', { title: product.title })}
                          />
                        ) : null}
                      </Block>
                    );
                  case 'perks': {
                    const lines = linesOf(block.settings.perks);
                    return lines.length === 0 ? null : (
                      <Block key={block.id} block={block}>
                        <ul className="perks">
                          {lines.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </Block>
                    );
                  }
                  case 'description':
                    return product.descriptionHtml === '' ? null : (
                      <Block key={block.id} block={block}>
                        <Fold heading={t('product.about')} open>
                          <RichText html={product.descriptionHtml} className="rte" />
                        </Fold>
                      </Block>
                    );
                  case 'facts': {
                    const known = factsOf(product);
                    return known.length === 0 ? null : (
                      <Block key={block.id} block={block}>
                        <Fold
                          heading={block.settings.heading ?? t('product.facts')}
                          setting="heading"
                        >
                          <dl className="facts">
                            {known.map(({ key, name, text }) => (
                              <div key={key}>
                                <dt>{name}</dt>
                                <dd>{text}</dd>
                              </div>
                            ))}
                          </dl>
                        </Fold>
                      </Block>
                    );
                  }
                  case 'text': {
                    const { heading, body } = block.settings;
                    const words = <RichText html={body} className="rte" setting="body" />;
                    return (
                      <Block key={block.id} block={block}>
                        {heading === null ? (
                          words
                        ) : (
                          <Fold heading={heading} setting="heading">
                            {words}
                          </Fold>
                        )}
                      </Block>
                    );
                  }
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
          {settings.stickyBuy ? (
            <StickyBuy
              title={product.title}
              prices={prices}
              addLabel={t('product.addToCart')}
              soldOutLabel={t('product.soldOut')}
            />
          ) : null}
        </ProductProvider>
      </section>
    );
  },
  styles: css`
    .product {
      padding-block-start: 0;
    }
    .product__layout {
      display: grid;
      gap: 1.75rem;
    }
    .product__media {
      margin-inline: calc(-1 * var(--gutter));
      min-inline-size: 0;
    }
    .product__info {
      display: grid;
      gap: 1.5rem;
      align-content: start;
    }
    .product__info > * {
      min-inline-size: 0;
    }
    .product__title h1 {
      margin: 0;
      font-size: clamp(1.75rem, 1.4rem + 1.4vw, 2.5rem);
      line-height: 1.15;
      letter-spacing: var(--track-tight);
    }
    .product__price {
      font-size: 1.25rem;
    }
    .product__choices {
      display: grid;
      gap: 0.75rem;
    }
    .product__buy {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0.75rem;
      align-items: start;
    }
    .product__buy .button {
      min-block-size: 3.25rem;
    }
    .product__buy > .wish {
      inline-size: 3.25rem;
      block-size: 3.25rem;
      border: 1px solid var(--c-border);
      border-radius: var(--button-radius, var(--radius));
    }

    .look-gallery {
      position: relative;
    }
    .look-gallery__strip {
      display: grid;
      grid-auto-columns: 100%;
      grid-auto-flow: column;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .look-gallery__strip::-webkit-scrollbar {
      display: none;
    }
    .look-gallery__strip > li {
      scroll-snap-align: start;
    }
    .look-gallery__picture {
      display: block;
      inline-size: 100%;
      padding: 0;
      border: 0;
      border-radius: 0;
      aspect-ratio: 3 / 4;
      cursor: zoom-in;
    }
    .look-gallery__picture:focus-visible {
      outline-offset: -4px;
    }
    .look-gallery__place {
      position: absolute;
      inset-block-end: 0.75rem;
      inset-inline-end: 0.75rem;
      margin: 0;
      padding-block: 0.125rem;
      padding-inline: 0.625rem;
      background-color: var(--c-bg);
      font-size: 0.8125rem;
    }
    @media (min-width: 60em) {
      .product {
        padding-block-start: 2rem;
      }
      .product__layout {
        grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
        gap: 4rem;
        align-items: start;
      }
      .product__media {
        margin-inline: 0;
      }
      .product__info {
        position: sticky;
        inset-block-start: 6.5rem;
      }
      .look-gallery__strip {
        grid-auto-columns: auto;
        grid-auto-flow: row;
        overflow: visible;
        gap: 0.75rem;
      }
      .look-gallery[data-layout='mosaic'] .look-gallery__strip {
        grid-template-columns: 1fr 1fr;
      }
      .look-gallery[data-layout='mosaic'] li:only-child,
      .look-gallery[data-layout='mosaic'] li:nth-child(3):last-child {
        grid-column: 1 / -1;
      }
      .look-gallery__picture {
        border-radius: var(--radius);
      }
      .look-gallery__place {
        display: none;
      }
    }

    .look-zoom {
      inline-size: 100vw;
      max-inline-size: none;
      block-size: 100dvh;
      max-block-size: none;
      margin: 0;
      padding: 0;
      border: 0;
      overflow: hidden;
      background-color: var(--c-bg);
      color: var(--c-fg);
    }
    .look-zoom__picture {
      block-size: 100%;
      overflow: auto;
      overscroll-behavior: contain;
    }
    .look-zoom__picture img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: contain;
    }
    .look-zoom .icon-button {
      background-color: var(--c-bg);
    }
    .look-zoom__close {
      position: absolute;
      inset-block-start: 0.75rem;
      inset-inline-end: 0.75rem;
    }
    .look-zoom__turn {
      position: absolute;
      inset-block-end: 1rem;
      inset-inline: 0;
      display: flex;
      justify-content: center;
      gap: 0.5rem;
    }
    .look-zoom__previous .icon {
      transform: scaleX(-1);
    }
    [dir='rtl'] .look-zoom__previous .icon {
      transform: none;
    }

    .picker,
    .quick-add__choices {
      display: grid;
      gap: 1.25rem;
    }
    .picker__group {
      margin: 0;
      padding: 0;
      border: 0;
      min-inline-size: 0;
    }
    .picker__group legend {
      margin-block-end: 0.625rem;
      padding: 0;
    }
    .picker__group legend {
      color: var(--c-quiet);
    }
    .picker__chosen {
      color: var(--c-fg);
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
      gap: 0.5rem;
      min-inline-size: 3rem;
      min-block-size: 2.75rem;
      padding-inline: 0.875rem;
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
    .picker__value:hover {
      border-color: var(--c-fg);
    }
    .picker__value:has(:checked) {
      border-color: var(--c-accent);
      background-color: var(--c-accent);
      color: var(--c-on-accent);
    }
    .picker__value:has(:focus-visible) {
      outline: 2px solid var(--c-fg);
      outline-offset: 2px;
    }
    .picker__value[data-state='sold-out'],
    .picker__value[data-state='unavailable'] {
      border-style: dashed;
      text-decoration: line-through;
    }
    .picker__value[data-state='unavailable'] {
      cursor: not-allowed;
    }
    /* On the product's page a color is its dot; its name stands beside the option's. */
    .product .picker__value[data-swatch] {
      min-inline-size: 2.75rem;
      padding: 0;
      border-color: transparent;
      border-radius: 50%;
      background: none;
    }
    .product .picker__value[data-swatch] > span:not(.swatch) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .product .picker__value[data-swatch] .swatch {
      inline-size: 2rem;
      block-size: 2rem;
    }
    .product .picker__value[data-swatch]:hover {
      border-color: var(--c-border);
    }
    .product .picker__value[data-swatch]:has(:checked) {
      border-color: var(--c-fg);
    }

    .perks {
      display: grid;
      gap: 0.375rem;
      margin: 0;
      padding: 0;
      list-style: none;
      font-size: 0.9375rem;
    }
    .perks > li {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0.625rem;
    }
    .perks > li::before {
      content: '✓';
      content: '✓' / '';
    }
    .product__info > :has(> .fold) {
      margin-block-start: -1.5rem;
      border-block-end: 1px solid var(--c-line);
    }
    :not(:has(> .fold)) + :has(> .fold) {
      border-block-start: 1px solid var(--c-line);
    }
    .product__info > :not(:has(> .fold)) + :has(> .fold) {
      margin-block-start: 0;
    }
    .fold > summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      min-block-size: 3.5rem;
      list-style: none;
      cursor: pointer;
    }
    .fold > summary::-webkit-details-marker {
      display: none;
    }
    .fold > summary::after {
      font-size: 1.25rem;
      content: '+';
    }
    .fold[open] > summary::after {
      content: '–';
    }
    .fold__heading {
      margin: 0;
      font-size: 1.0625rem;
    }
    .fold__content {
      padding-block-end: 1.5rem;
    }
    .facts {
      display: grid;
      gap: 0.75rem;
      margin: 0;
    }
    .facts > div {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
      gap: 1rem;
    }
    .facts dt {
      color: var(--c-quiet);
    }
    .facts dd {
      margin: 0;
      white-space: pre-line;
    }

    .sticky-buy {
      position: fixed;
      inset-block-end: 0;
      inset-inline: 0;
      z-index: 9;
      padding-block: 0.75rem calc(0.75rem + env(safe-area-inset-bottom));
      border-block-start: 1px solid var(--c-line);
      background-color: var(--c-bg);
      animation: boutique-rise 0.25s ease-out;
    }
    .sticky-buy[hidden] {
      display: none;
    }
    .sticky-buy__inner {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 1rem;
      align-items: center;
    }
    .sticky-buy__piece {
      font-size: 0.9375rem;
    }
    .sticky-buy__piece > p {
      margin: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .size-guide {
      display: grid;
      gap: 1.25rem;
    }
    .size-guide__units {
      display: flex;
      inline-size: fit-content;
      margin: 0;
      padding: 0;
      border: 1px solid var(--c-border);
      border-radius: var(--radius);
    }
    .size-guide__units label {
      position: relative;
      display: grid;
      place-items: center;
      min-block-size: 2.75rem;
      padding-inline: 1.25rem;
      border-radius: max(0px, calc(var(--radius) - 1px));
      cursor: pointer;
    }
    .size-guide__units input {
      position: absolute;
      inset: 0;
      margin: 0;
      opacity: 0;
      cursor: inherit;
    }
    .size-guide__units label:has(:checked) {
      background-color: var(--c-accent);
      color: var(--c-on-accent);
    }
    .size-guide__units label:has(:focus-visible) {
      outline: 2px solid var(--c-fg);
      outline-offset: 2px;
    }
    .size-guide__chart {
      overflow-x: auto;
    }
    .size-guide table {
      inline-size: 100%;
      border-collapse: collapse;
    }
    .size-guide :is(th, td) {
      padding-block: 0.75rem;
      padding-inline: 0.75rem;
      border-block-end: 1px solid var(--c-line);
      text-align: start;
      white-space: nowrap;
    }
    .size-guide thead th {
      font-size: 0.8125rem;
      font-weight: 400;
      color: var(--c-quiet);
    }
    .size-guide tbody th {
      font-weight: 600;
    }
    .size-guide tr[data-fits] > * {
      background-color: var(--c-subtle);
    }
    .size-guide__finder {
      display: grid;
      gap: 0.75rem;
      padding: 1.25rem;
      background-color: var(--c-subtle);
    }
    .size-guide__finder > * {
      margin: 0;
    }
    .size-guide__fields {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
      gap: 0.75rem;
    }
    .size-guide__answer {
      min-block-size: 1.5rem;
      font-family: var(--font-heading);
      font-size: 1.125rem;
    }
  `,
});
