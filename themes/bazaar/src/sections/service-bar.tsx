import { colorScheme } from '@sb/theme-base/kit';
import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  s,
} from '@sb/theme-sdk';

const service = defineBlock({
  type: 'service',
  name: 'blocks.service.name',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 60 }),
    text: s.text({ label: 'settings.text', maxLength: 160 }),
  },
});

/** What shoppers can count on, side by side: shipping, returns, support. */
export const serviceBar = defineSection({
  type: 'service-bar',
  name: 'sections.serviceBar.name',
  category: 'proof',
  blocks: [service],
  maxBlocks: 6,
  settings: { colorScheme: colorScheme('surface') },
  presets: [
    {
      name: 'presets.services',
      blocks: [
        {
          type: 'service',
          settings: {
            heading: 'placeholders.promiseShipping',
            text: 'placeholders.promiseShippingText',
          },
        },
        {
          type: 'service',
          settings: {
            heading: 'placeholders.promiseReturns',
            text: 'placeholders.promiseReturnsText',
          },
        },
        {
          type: 'service',
          settings: {
            heading: 'placeholders.promiseSupport',
            text: 'placeholders.promiseSupportText',
          },
        },
      ],
    },
  ],
  Component: ({ settings, blocks }) => {
    const shown = blocks.filter(
      ({ settings: { heading, text } }) => heading !== null || text !== null,
    );
    return shown.length === 0 ? null : (
      <section
        className="service-bar"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <ul className="page-width service-bar__list">
          {shown.map((block) => (
            <Block key={block.id} block={block} as="li">
              {block.settings.heading === null ? null : (
                <p className="service-bar__heading" {...editable('heading')}>
                  {block.settings.heading}
                </p>
              )}
              {block.settings.text === null ? null : (
                <p {...editable('text')}>{block.settings.text}</p>
              )}
            </Block>
          ))}
        </ul>
      </section>
    );
  },
  styles: css`
    .service-bar {
      padding-block: 1.5rem;
    }
    .service-bar__list {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
      gap: 1rem 2rem;
      margin-block: 0;
      list-style: none;
    }
    .service-bar__list p {
      margin: 0;
    }
    .service-bar__heading {
      font-weight: 700;
    }
  `,
});
