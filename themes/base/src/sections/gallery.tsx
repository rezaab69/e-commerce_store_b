import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Image,
  s,
} from '@sb/theme-sdk';

import { colorScheme, columns } from '../settings.ts';

const picture = defineBlock({
  type: 'picture',
  name: 'blocks.picture.name',
  settings: {
    image: s.image({ label: 'settings.image' }),
    caption: s.text({ label: 'blocks.picture.settings.caption', maxLength: 160 }),
  },
});

/** Pictures in a grid, each with a caption if it has one. */
export const gallery = defineSection({
  type: 'gallery',
  name: 'sections.gallery.name',
  category: 'content',
  blocks: [picture],
  maxBlocks: 24,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    columns: columns('3'),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.gallery.name',
      blocks: [{ type: 'picture' }, { type: 'picture' }, { type: 'picture' }],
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
            <div className="section__header">
              <h2 {...editable('heading')}>{settings.heading}</h2>
            </div>
          )}
          <ul className="grid" data-columns={settings.columns}>
            {shown.map((block) => (
              <Block key={block.id} block={block} as="li">
                <figure className="gallery-picture">
                  <div className="media">
                    <Image
                      image={block.settings.image}
                      sizes={`(min-width: 48em) calc(100vw / ${settings.columns}), 50vw`}
                    />
                  </div>
                  {block.settings.caption === null ? null : (
                    <figcaption {...editable('caption')}>{block.settings.caption}</figcaption>
                  )}
                </figure>
              </Block>
            ))}
          </ul>
        </div>
      </section>
    );
  },
  styles: css`
    .gallery-picture {
      display: grid;
      gap: 0.5rem;
      margin: 0;
    }
    .gallery-picture figcaption {
      font-size: 0.875rem;
    }
  `,
});
