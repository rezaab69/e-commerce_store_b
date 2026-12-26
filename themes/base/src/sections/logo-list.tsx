import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  s,
} from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

const logo = defineBlock({
  type: 'logo',
  name: 'blocks.logo.name',
  settings: {
    image: s.image({ label: 'settings.image', info: 'blocks.logo.info' }),
    link: s.link({ label: 'settings.link' }),
  },
});

/** The logos of brands, partners or magazines, in a row that wraps. */
export const logoList = defineSection({
  type: 'logo-list',
  name: 'sections.logoList.name',
  category: 'proof',
  blocks: [logo],
  maxBlocks: 16,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.logoList.name',
      settings: { heading: 'placeholders.logosHeading' },
      blocks: [{ type: 'logo' }, { type: 'logo' }, { type: 'logo' }, { type: 'logo' }],
    },
  ],
  Component: ({ settings, blocks }) => {
    const shown = blocks.filter((block) => block.settings.image !== null);
    return shown.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          {settings.heading === null ? null : (
            <h2 className="h4 logo-list__heading" {...editable('heading')}>
              {settings.heading}
            </h2>
          )}
          <ul className="logo-list">
            {shown.map((block) => {
              const image = <Image image={block.settings.image} sizes="10rem" />;
              return (
                <Block key={block.id} block={block} as="li">
                  {block.settings.link === null || block.settings.image?.alt === '' ? (
                    image
                  ) : (
                    <Link to={block.settings.link}>{image}</Link>
                  )}
                </Block>
              );
            })}
          </ul>
        </div>
      </section>
    );
  },
  styles: css`
    .logo-list__heading {
      text-align: center;
    }
    .logo-list {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem 3rem;
      align-items: center;
      justify-content: center;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .logo-list img {
      inline-size: 8rem;
      block-size: 4rem;
      object-fit: contain;
    }
  `,
});
