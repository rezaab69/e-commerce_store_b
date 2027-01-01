import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  s,
} from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

const stat = defineBlock({
  type: 'stat',
  name: 'blocks.stat.name',
  settings: {
    value: s.text({ label: 'blocks.stat.settings.value', maxLength: 40 }),
    text: s.text({ label: 'settings.text', maxLength: 120 }),
  },
});

/** A few large figures, such as years in business or orders sent, each with what it counts. */
export const stats = defineSection({
  type: 'stats',
  name: 'sections.stats.name',
  category: 'proof',
  blocks: [stat],
  maxBlocks: 6,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    alignment: s.alignment({ label: 'settings.alignment', default: 'center' }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    {
      name: 'sections.stats.name',
      settings: { heading: 'placeholders.statsHeading' },
      blocks: [
        {
          type: 'stat',
          settings: { value: 'placeholders.statValue', text: 'placeholders.statYears' },
        },
        {
          type: 'stat',
          settings: { value: 'placeholders.statValue', text: 'placeholders.statOrders' },
        },
        {
          type: 'stat',
          settings: { value: 'placeholders.statValue', text: 'placeholders.statMakers' },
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
          <ul className="stats">
            {blocks.map((block) => (
              <Block key={block.id} block={block} as="li" className="stats__item">
                <p className="stats__value" {...editable('value')}>
                  {block.settings.value}
                </p>
                <p className="stats__text" {...editable('text')}>
                  {block.settings.text}
                </p>
              </Block>
            ))}
          </ul>
        </div>
      </section>
    ),
  styles: css`
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
      gap: 2rem 1.5rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .stats__value,
    .stats__text {
      margin: 0;
    }
    .stats__value {
      font-family: var(--font-heading);
      font-size: clamp(2rem, 6vw, 3.25rem);
      font-weight: var(--heading-weight);
      line-height: 1.1;
      font-variant-numeric: tabular-nums;
    }
    [data-alignment='center'] .stats__item {
      text-align: center;
    }
    [data-alignment='end'] .stats__item {
      text-align: end;
    }
  `,
});
