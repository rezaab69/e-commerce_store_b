// An outfit to shop from (P5-WP10): a picture with a point on each piece of it. A point and the piece's
// row beside the picture open the same sizes; the picture is never the only way to a piece.
import { colorScheme } from '@sb/theme-base/kit';
import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  Price,
  RichText,
  s,
} from '@sb/theme-sdk';
import type { CSSProperties } from 'react';

import { productPath, QuickAddButton } from '../components/piece-card.tsx';
import { t } from '../text.ts';

const PLACE = { min: 0, max: 100, step: 1, unit: '%' } as const;

const piece = defineBlock({
  type: 'look-piece',
  name: 'blocks.lookPiece.name',
  settings: {
    product: s.product({ label: 'settings.product' }),
    x: s.range({
      label: 'blocks.lookPiece.settings.x',
      info: 'blocks.lookPiece.settings.xInfo',
      ...PLACE,
      default: 50,
    }),
    y: s.range({ label: 'blocks.lookPiece.settings.y', ...PLACE, default: 50 }),
  },
});

export const shopTheLook = defineSection({
  type: 'shop-the-look',
  name: 'sections.shopTheLook.name',
  category: 'products',
  maxPerTemplate: 4,
  blocks: [piece],
  maxBlocks: 6,
  settings: {
    image: s.image({ label: 'settings.image' }),
    kicker: s.text({ label: 'settings.kicker', maxLength: 60 }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    mirrored: s.checkbox({ label: 'settings.mirrored' }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    {
      name: 'sections.shopTheLook.name',
      settings: { heading: 'placeholders.lookHeading', text: 'placeholders.lookText' },
      blocks: [
        { type: 'look-piece', settings: { x: 40, y: 35 } },
        { type: 'look-piece', settings: { x: 58, y: 65 } },
      ],
    },
  ],
  async loader({ blocks, storefront }) {
    const ids = blocks.flatMap(({ settings }) => settings.product ?? []);
    return ids.length === 0 ? [] : storefront.products.list([...new Set(ids)]);
  },
  Component: ({ settings, blocks, data }) => {
    const pieces = blocks.flatMap((block) => {
      const product = data?.find(({ id }) => id === block.settings.product);
      return product === undefined ? [] : [{ block, product }];
    });
    if (settings.image === null && pieces.length === 0) return null;
    return (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width look" data-mirrored={settings.mirrored ? '' : undefined}>
          {settings.image === null ? null : (
            <div className="look__picture">
              <Image image={settings.image} sizes="(min-width: 60em) 50vw, 100vw" />
              {pieces.map(({ block, product }, index) => (
                <div
                  key={block.id}
                  className="look__place"
                  style={
                    {
                      '--x': `${String(block.settings.x)}%`,
                      '--y': `${String(block.settings.y)}%`,
                    } as CSSProperties
                  }
                >
                  {product.available ? (
                    <QuickAddButton
                      product={product}
                      className="look__point"
                      name={t('look.point', { number: index + 1, title: product.title })}
                    >
                      {t('look.number', { number: index + 1 })}
                    </QuickAddButton>
                  ) : (
                    <Link
                      to={productPath(product.handle)}
                      className="look__point"
                      aria-label={t('look.point', {
                        number: index + 1,
                        title: t('look.soldOut', { title: product.title }),
                      })}
                    >
                      {t('look.number', { number: index + 1 })}
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="look__side">
            {settings.kicker === null ? null : (
              <p className="kicker" {...editable('kicker')}>
                {settings.kicker}
              </p>
            )}
            <h2 {...editable('heading')}>{settings.heading ?? t('look.heading')}</h2>
            <RichText html={settings.text} className="rte" setting="text" />
            {pieces.length === 0 ? null : (
              <ul className="look__pieces">
                {pieces.map(({ block, product }, index) => (
                  <li key={block.id}>
                    <Block block={block} className="look__piece">
                      <span className="look__number" aria-hidden="true">
                        {t('look.number', { number: index + 1 })}
                      </span>
                      <div className="media look__thumbnail">
                        <Image image={product.featuredImage} sizes="6rem" decorative />
                      </div>
                      <div className="look__words">
                        <h3 className="card__title">
                          <Link to={productPath(product.handle)}>{product.title}</Link>
                        </h3>
                        <Price
                          className="price"
                          price={product.price}
                          compareAtPrice={product.compareAtPrice}
                          from={product.priceVaries}
                        />
                      </div>
                      {product.available ? (
                        <QuickAddButton
                          product={product}
                          className="look__add"
                          name={t('look.chooseFor', { title: product.title })}
                        >
                          {t('look.choose')}
                        </QuickAddButton>
                      ) : (
                        <span>{t('product.soldOut')}</span>
                      )}
                    </Block>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    );
  },
  styles: css`
    .look {
      display: grid;
      gap: 2rem;
      align-items: center;
    }
    .look__picture {
      position: relative;
    }
    .look__picture > img {
      inline-size: 100%;
      border-radius: var(--radius);
    }
    /* Measured from the picture's left edge in every language: a picture is not mirrored. */
    .look__place {
      position: absolute;
      inset-block-start: var(--y);
      inset-inline-start: var(--x);
      transform: translate(-50%, -50%);
    }
    [dir='rtl'] .look__place {
      inset-inline-start: auto;
      inset-inline-end: var(--x);
    }
    .look__point {
      display: grid;
      place-items: center;
      inline-size: 2.75rem;
      block-size: 2.75rem;
      border: 0.375rem solid rgb(255 255 255 / 0.55);
      border-radius: 50%;
      background-color: #ffffff;
      background-clip: padding-box;
      color: #1c1416;
      font-size: 0.875rem;
      text-decoration: none;
      transition: transform 0.25s ease;
    }
    .look__point:hover {
      transform: scale(1.12);
    }
    .look__side {
      display: grid;
      gap: 1rem;
      align-content: center;
    }
    .look__side > * {
      margin: 0;
    }
    .look__pieces {
      padding: 0;
      list-style: none;
    }
    .look__piece {
      display: grid;
      grid-template-columns: auto 4.5rem minmax(0, 1fr) auto;
      gap: 1rem;
      align-items: center;
      padding-block: 1rem;
      border-block-end: 1px solid var(--c-line);
    }
    .look__number {
      font-family: var(--font-heading);
      font-size: 1.25rem;
    }
    .look__thumbnail {
      aspect-ratio: 3 / 4;
    }
    .look__words a {
      text-decoration: none;
    }
    .look__words a:hover {
      text-decoration: underline;
    }
    .look__add {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
      font-size: 0.875rem;
    }
    .look__piece .card__title {
      font-family: var(--font-body);
      font-weight: 400;
    }
    @media (max-width: 29.99em) {
      .look__piece {
        grid-template-columns: auto 3.75rem minmax(0, 1fr);
        gap: 0 1rem;
      }
      .look__thumbnail {
        grid-row: span 2;
      }
      .look__number {
        grid-row: span 2;
      }
    }
    @media (min-width: 60em) {
      .look {
        grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
        gap: 5rem;
      }
      .look[data-mirrored] .look__picture {
        order: 1;
      }
    }
  `,
});
