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

const testimonial = defineBlock({
  type: 'testimonial',
  name: 'blocks.testimonial.name',
  settings: {
    quote: s.textarea({ label: 'blocks.testimonial.settings.quote', maxLength: 600 }),
    author: s.text({ label: 'blocks.testimonial.settings.author', maxLength: 80 }),
    role: s.text({ label: 'blocks.testimonial.settings.role', maxLength: 80 }),
  },
});

/** What customers say, in columns. */
export const testimonials = defineSection({
  type: 'testimonials',
  name: 'sections.testimonials.name',
  category: 'proof',
  blocks: [testimonial],
  maxBlocks: 9,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    {
      name: 'sections.testimonials.name',
      settings: { heading: 'placeholders.testimonialsHeading' },
      blocks: [1, 2, 3].map(() => ({
        type: 'testimonial' as const,
        settings: { quote: 'placeholders.quote', author: 'placeholders.author' },
      })),
    },
  ],
  Component: ({ settings, blocks }) => {
    const shown = blocks.filter((block) => block.settings.quote !== null);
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
          <ul className="testimonials">
            {shown.map((block) => (
              <Block key={block.id} block={block} as="li">
                <figure className="testimonial">
                  <blockquote {...editable('quote')}>{block.settings.quote}</blockquote>
                  {block.settings.author === null ? null : (
                    <figcaption>
                      <span className="testimonial__author" {...editable('author')}>
                        {block.settings.author}
                      </span>
                      {block.settings.role === null ? null : (
                        <span {...editable('role')}>{block.settings.role}</span>
                      )}
                    </figcaption>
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
    .testimonials {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
      gap: 1.5rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .testimonial {
      display: grid;
      gap: 1rem;
      align-content: space-between;
      block-size: 100%;
      margin: 0;
      padding: 1.5rem;
      border: 1px solid var(--c-border);
      border-radius: var(--radius);
    }
    .testimonial blockquote {
      margin: 0;
      white-space: pre-line;
    }
    .testimonial figcaption {
      display: grid;
      font-size: 0.875rem;
    }
    .testimonial__author {
      font-weight: 600;
    }
  `,
});
