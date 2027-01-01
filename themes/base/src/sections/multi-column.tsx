import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  RichText,
  s,
} from '@sb/theme-sdk';

import { colorScheme, columns } from '../settings.ts';

const column = defineBlock({
  type: 'column',
  name: 'blocks.column.name',
  settings: {
    image: s.image({ label: 'settings.image' }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    linkLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    link: s.link({ label: 'settings.link' }),
  },
});

/** Columns of an image, a heading, text and a link, such as the store's promises. */
export const multiColumn = defineSection({
  type: 'multi-column',
  name: 'sections.multiColumn.name',
  category: 'content',
  blocks: [column],
  maxBlocks: 6,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    columns: columns('3'),
    alignment: s.alignment({ label: 'settings.alignment' }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.multiColumn.name',
      blocks: [{ type: 'column' }, { type: 'column' }, { type: 'column' }],
    },
    {
      name: 'presets.promises',
      settings: { heading: 'placeholders.promisesHeading', alignment: 'center' },
      blocks: [
        {
          type: 'column',
          settings: {
            heading: 'placeholders.promiseShipping',
            text: 'placeholders.promiseShippingText',
          },
        },
        {
          type: 'column',
          settings: {
            heading: 'placeholders.promiseReturns',
            text: 'placeholders.promiseReturnsText',
          },
        },
        {
          type: 'column',
          settings: {
            heading: 'placeholders.promiseSupport',
            text: 'placeholders.promiseSupportText',
          },
        },
      ],
    },
    {
      name: 'presets.team',
      settings: { heading: 'placeholders.teamHeading', columns: '4', alignment: 'center' },
      blocks: [
        {
          type: 'column',
          settings: { heading: 'placeholders.author', text: 'placeholders.teamText' },
        },
        {
          type: 'column',
          settings: { heading: 'placeholders.author', text: 'placeholders.teamText' },
        },
        {
          type: 'column',
          settings: { heading: 'placeholders.author', text: 'placeholders.teamText' },
        },
        {
          type: 'column',
          settings: { heading: 'placeholders.author', text: 'placeholders.teamText' },
        },
      ],
    },
    {
      name: 'presets.steps',
      settings: { heading: 'placeholders.stepsHeading', colorScheme: 'surface' },
      blocks: [
        {
          type: 'column',
          settings: { heading: 'placeholders.stepOne', text: 'placeholders.stepText' },
        },
        {
          type: 'column',
          settings: { heading: 'placeholders.stepTwo', text: 'placeholders.stepText' },
        },
        {
          type: 'column',
          settings: { heading: 'placeholders.stepThree', text: 'placeholders.stepText' },
        },
      ],
    },
  ],
  Component: ({ settings, blocks }) =>
    blocks.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div
          className="page-width"
          data-alignment={settings.alignment}
          {...editableAttributes({ 'data-alignment': 'alignment' })}
        >
          {settings.heading === null ? null : (
            <div className="section__header">
              <h2 {...editable('heading')}>{settings.heading}</h2>
            </div>
          )}
          <ul className="grid multi-column" data-columns={settings.columns}>
            {blocks.map((block) => (
              <Block key={block.id} block={block} as="li" className="multi-column__item">
                {block.settings.image === null ? null : (
                  <div className="media">
                    <Image
                      image={block.settings.image}
                      sizes={`(min-width: 48em) calc(100vw / ${settings.columns}), 100vw`}
                    />
                  </div>
                )}
                {block.settings.heading === null ? null : (
                  <h3 className="h4" {...editable('heading')}>
                    {block.settings.heading}
                  </h3>
                )}
                <RichText html={block.settings.text} className="rte" setting="text" />
                {block.settings.linkLabel === null || block.settings.link === null ? null : (
                  <Link to={block.settings.link} setting="linkLabel">
                    {block.settings.linkLabel}
                  </Link>
                )}
              </Block>
            ))}
          </ul>
        </div>
      </section>
    ),
  styles: css`
    .multi-column {
      grid-template-columns: minmax(0, 1fr);
    }
    @media (min-width: 48em) {
      .multi-column {
        grid-template-columns: repeat(var(--columns, 3), minmax(0, 1fr));
      }
    }
    .multi-column__item {
      display: grid;
      gap: 0.75rem;
      align-content: start;
    }
    .multi-column__item > * {
      margin: 0;
    }
    [data-alignment='center'] .multi-column__item {
      justify-items: center;
    }
  `,
});
