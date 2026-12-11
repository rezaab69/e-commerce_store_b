import { defineSection, RichText, s } from '@sb/theme-sdk';

/** A heading and formatted text, in any template. */
export const richText = defineSection({
  type: 'rich-text',
  name: 'sections.richText.name',
  settings: {
    heading: s.text({ label: 'sections.richText.settings.heading' }),
    body: s.richtext({ label: 'sections.richText.settings.body' }),
    alignment: s.alignment({ label: 'sections.richText.settings.alignment' }),
  },
  presets: [{ name: 'sections.richText.name' }],
  Component: ({ settings }) => (
    <section data-alignment={settings.alignment}>
      {settings.heading === null ? null : <h2>{settings.heading}</h2>}
      <RichText html={settings.body} />
    </section>
  ),
});
