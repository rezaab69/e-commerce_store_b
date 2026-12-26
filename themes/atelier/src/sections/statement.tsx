import { colorScheme } from '@sb/theme-base/kit';
import { css, defineSection, editable, editableAttributes, s } from '@sb/theme-sdk';

/** One sentence in large letters, between two sections. */
export const statement = defineSection({
  type: 'statement',
  name: 'sections.statement.name',
  category: 'content',
  settings: {
    text: s.textarea({ label: 'settings.text', maxLength: 300 }),
    source: s.text({ label: 'sections.statement.settings.source', maxLength: 80 }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.statement.name', settings: { text: 'placeholders.statement' } }],
  Component: ({ settings }) =>
    settings.text === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <figure className="page-width statement">
          <blockquote {...editable('text')}>{settings.text}</blockquote>
          {settings.source === null ? null : (
            <figcaption {...editable('source')}>{settings.source}</figcaption>
          )}
        </figure>
      </section>
    ),
  styles: css`
    .statement {
      display: grid;
      gap: 1rem;
      justify-items: center;
      margin-block: 0;
      text-align: center;
    }
    .statement blockquote {
      max-inline-size: 48rem;
      margin: 0;
      font-family: var(--font-heading);
      font-size: clamp(1.5rem, 4vw, 2.5rem);
      line-height: 1.3;
    }
    .statement figcaption {
      font-size: 0.875rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
  `,
});
