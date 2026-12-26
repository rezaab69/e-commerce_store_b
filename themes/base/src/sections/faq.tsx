import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  RichText,
  s,
} from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

const question = defineBlock({
  type: 'question',
  name: 'blocks.question.name',
  settings: {
    question: s.text({ label: 'blocks.question.settings.question', maxLength: 200 }),
    answer: s.richtext({ label: 'blocks.question.settings.answer', maxLength: 3_000 }),
  },
});

/** Questions whose answers open in place, without a script. */
export const faq = defineSection({
  type: 'faq',
  name: 'sections.faq.name',
  category: 'content',
  blocks: [question],
  maxBlocks: 30,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.faq.name',
      settings: { heading: 'placeholders.faqHeading' },
      blocks: [
        {
          type: 'question',
          settings: { question: 'placeholders.faqShipping', answer: 'placeholders.faqAnswer' },
        },
        {
          type: 'question',
          settings: { question: 'placeholders.faqReturns', answer: 'placeholders.faqAnswer' },
        },
        {
          type: 'question',
          settings: { question: 'placeholders.faqPayment', answer: 'placeholders.faqAnswer' },
        },
      ],
    },
  ],
  Component: ({ settings, blocks }) => {
    const shown = blocks.filter((block) => block.settings.question !== null);
    return shown.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width page-content">
          {settings.heading === null ? null : <h2 {...editable('heading')}>{settings.heading}</h2>}
          {shown.map((block) => (
            <Block key={block.id} block={block}>
              <details className="faq__item">
                <summary {...editable('question')}>{block.settings.question}</summary>
                <RichText
                  html={block.settings.answer}
                  className="rte faq__answer"
                  setting="answer"
                />
              </details>
            </Block>
          ))}
        </div>
      </section>
    );
  },
  styles: css`
    .faq__item {
      border-block-end: 1px solid var(--c-border);
    }
    .faq__item > summary {
      padding-block: 0.75rem;
      min-block-size: 2.75rem;
      font-weight: 600;
      cursor: pointer;
    }
    .faq__answer {
      padding-block-end: 1rem;
    }
  `,
});
