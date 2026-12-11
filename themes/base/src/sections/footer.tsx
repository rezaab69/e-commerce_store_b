import { defineSection, s } from '@sb/theme-sdk';

/** The footer group's section: a line of text; menus and payment icons arrive in P3-WP5. */
export const footer = defineSection({
  type: 'footer',
  name: 'sections.footer.name',
  templates: ['group.footer'],
  maxPerTemplate: 1,
  settings: {
    text: s.text({ label: 'sections.footer.settings.text' }),
  },
  Component: ({ settings }) => (
    <footer>{settings.text === null ? null : <p>{settings.text}</p>}</footer>
  ),
});
