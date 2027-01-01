import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  s,
} from '@sb/theme-sdk';

import { CheckIcon, CloseIcon } from '../components/icons.tsx';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

const point = defineBlock({
  type: 'comparison-point',
  name: 'blocks.comparisonPoint.name',
  settings: {
    text: s.text({ label: 'settings.text', maxLength: 120 }),
    ours: s.checkbox({ label: 'blocks.comparisonPoint.settings.ours', default: true }),
    theirs: s.checkbox({ label: 'blocks.comparisonPoint.settings.theirs' }),
  },
});

function Mark({ yes }: { readonly yes: boolean }) {
  return (
    <span className="comparison__mark" data-yes={yes ? '' : undefined}>
      {yes ? <CheckIcon /> : <CloseIcon />}
      <span className="visually-hidden">{t(yes ? 'comparison.yes' : 'comparison.no')}</span>
    </span>
  );
}

/** What the store offers beside what others do, point by point. */
export const comparison = defineSection({
  type: 'comparison',
  name: 'sections.comparison.name',
  category: 'proof',
  blocks: [point],
  maxBlocks: 12,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    ours: s.text({ label: 'sections.comparison.settings.ours', maxLength: 40 }),
    theirs: s.text({ label: 'sections.comparison.settings.theirs', maxLength: 40 }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.comparison.name',
      settings: { heading: 'placeholders.comparisonHeading' },
      blocks: [
        { type: 'comparison-point', settings: { text: 'placeholders.comparisonPoint' } },
        { type: 'comparison-point', settings: { text: 'placeholders.comparisonPoint' } },
        {
          type: 'comparison-point',
          settings: { text: 'placeholders.comparisonPoint', theirs: true },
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
        <div className="page-width">
          {settings.heading === null ? null : (
            <div className="section__header">
              <h2 {...editable('heading')}>{settings.heading}</h2>
            </div>
          )}
          <table className="comparison">
            <thead>
              <tr>
                <td />
                <th scope="col" {...editable('ours')}>
                  {settings.ours ?? t('comparison.ours')}
                </th>
                <th scope="col" {...editable('theirs')}>
                  {settings.theirs ?? t('comparison.theirs')}
                </th>
              </tr>
            </thead>
            <tbody>
              {blocks.map((block) => (
                <Block key={block.id} block={block} as="tr">
                  <th scope="row" {...editable('text')}>
                    {block.settings.text}
                  </th>
                  <td>
                    <Mark yes={block.settings.ours} />
                  </td>
                  <td>
                    <Mark yes={block.settings.theirs} />
                  </td>
                </Block>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    ),
  styles: css`
    .comparison {
      inline-size: 100%;
      max-inline-size: 48rem;
      margin-inline: auto;
      border-collapse: collapse;
    }
    .comparison :is(th, td) {
      padding: 0.875rem 0.5rem;
      border-block-end: 1px solid var(--c-border);
      text-align: center;
    }
    .comparison tbody th {
      font-weight: 400;
      text-align: start;
    }
    .comparison__mark {
      display: inline-flex;
    }
  `,
});
