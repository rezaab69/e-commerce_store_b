import { defineSection, editable, editableAttributes, RichText, s } from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

/** A heading and formatted text, in any template. */
export const richText = defineSection({
  type: 'rich-text',
  name: 'sections.richText.name',
  category: 'content',
  settings: {
    heading: s.text({ label: 'sections.richText.settings.heading' }),
    body: s.richtext({ label: 'sections.richText.settings.body' }),
    alignment: s.alignment({ label: 'sections.richText.settings.alignment' }),
    colorScheme: colorScheme(),
  },
  presets: [
    { name: 'sections.richText.name' },
    {
      name: 'presets.introduction',
      settings: {
        heading: 'placeholders.aboutHeading',
        body: 'placeholders.aboutText',
        alignment: 'center',
        colorScheme: 'surface',
      },
    },
  ],
  Component: ({ settings }) =>
    settings.heading === null && settings.body === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div
          className="page-width rich-text"
          data-alignment={settings.alignment}
          {...editableAttributes({ 'data-alignment': 'alignment' })}
        >
          {settings.heading === null ? null : <h2 {...editable('heading')}>{settings.heading}</h2>}
          <RichText html={settings.body} className="rte" setting="body" />
        </div>
      </section>
    ),
});
