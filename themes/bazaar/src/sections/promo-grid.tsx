import { colorScheme } from '@sb/theme-base/kit';
import {
  Block,
  css,
  currentStore,
  defineBlock,
  defineSection,
  editable,
  Image,
  Link,
  s,
} from '@sb/theme-sdk';

import { t } from '../text.ts';

const tile = defineBlock({
  type: 'tile',
  name: 'blocks.tile.name',
  settings: {
    image: s.image({ label: 'settings.image' }),
    heading: s.text({ label: 'settings.heading', maxLength: 80 }),
    text: s.text({ label: 'settings.text', maxLength: 160 }),
    link: s.link({ label: 'settings.link' }),
    wide: s.checkbox({ label: 'blocks.tile.settings.wide' }),
    colorScheme: colorScheme('accent'),
  },
});

/** Offers as tiles of a grid, each a picture or a color with a few words that lead somewhere. */
export const promoGrid = defineSection({
  type: 'promo-grid',
  name: 'sections.promoGrid.name',
  category: 'banners',
  blocks: [tile],
  maxBlocks: 8,
  settings: {},
  presets: [
    {
      name: 'presets.offers',
      blocks: [
        {
          type: 'tile',
          settings: {
            heading: 'placeholders.promoHeading',
            text: 'placeholders.promoText',
            link: { type: 'collections' },
            wide: true,
          },
        },
        {
          type: 'tile',
          settings: {
            heading: 'placeholders.offerHeading',
            text: 'placeholders.offerText',
            link: { type: 'collections' },
            colorScheme: 'inverse',
          },
        },
        {
          type: 'tile',
          settings: {
            heading: 'placeholders.offerHeading',
            text: 'placeholders.offerText',
            link: { type: 'collections' },
            colorScheme: 'surface',
          },
        },
      ],
    },
  ],
  Component: ({ blocks }) =>
    blocks.length === 0 ? null : (
      <section className="promo-grid">
        <ul className="page-width promo-grid__tiles">
          {blocks.map((block, index) => {
            const { image, heading, text, link, wide, colorScheme: scheme } = block.settings;
            // While it has no words, the first tile welcomes; the others are a color.
            const title =
              heading ?? (index === 0 ? t('hero.welcome', { store: currentStore().name }) : null);
            return (
              <Block
                key={block.id}
                block={block}
                as="li"
                className="promo-grid__tile"
                data-scheme={scheme}
                data-wide={wide ? '' : undefined}
              >
                {image === null ? null : (
                  <div className="promo-grid__media">
                    <Image
                      image={image}
                      sizes={
                        wide ? '(min-width: 48em) 66vw, 100vw' : '(min-width: 48em) 33vw, 100vw'
                      }
                      priority={index === 0}
                      decorative
                    />
                  </div>
                )}
                <div className="promo-grid__words">
                  {title === null ? null : (
                    <h2 className="h3">
                      {link === null ? (
                        <span {...editable('heading')}>{title}</span>
                      ) : (
                        <Link to={link} className="promo-grid__link" setting="heading">
                          {title}
                        </Link>
                      )}
                    </h2>
                  )}
                  {text === null ? null : <p {...editable('text')}>{text}</p>}
                </div>
              </Block>
            );
          })}
        </ul>
      </section>
    ),
  styles: css`
    .promo-grid {
      padding-block: 1.25rem;
    }
    .promo-grid__tiles {
      display: grid;
      gap: 1rem;
      margin-block: 0;
      list-style: none;
    }
    .promo-grid__tile {
      position: relative;
      display: grid;
      align-items: end;
      min-block-size: 14rem;
      overflow: hidden;
      border-radius: var(--radius);
    }
    .promo-grid__tile > * {
      grid-area: 1 / 1;
    }
    .promo-grid__media {
      align-self: stretch;
      position: relative;
    }
    .promo-grid__media img {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    .promo-grid__words {
      position: relative;
      display: grid;
      gap: 0.25rem;
      padding: 1.25rem;
    }
    /* Words on a picture stand on the tile's own color, so that they can always be read. */
    .promo-grid__media + .promo-grid__words {
      background-color: var(--c-bg);
    }
    .promo-grid__words > * {
      margin: 0;
    }
    .promo-grid__link {
      text-decoration: none;
    }
    .promo-grid__link::after {
      position: absolute;
      inset: 0;
      content: '';
    }
    .promo-grid__tile:hover .promo-grid__link {
      text-decoration: underline;
    }
    @media (min-width: 48em) {
      .promo-grid__tiles {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      .promo-grid__tile {
        min-block-size: 20rem;
      }
      .promo-grid__tile[data-wide] {
        grid-column: span 2;
      }
    }
  `,
});
