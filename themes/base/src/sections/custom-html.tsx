import { CustomHtml, defineSection, editable, editableAttributes, s } from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/**
 * The merchant's own HTML, such as a booking form of another service, in a sandboxed frame apart
 * from the page (storefront §15; THM-012). Nothing until there is some.
 */
export const customHtml = defineSection({
  type: 'custom-html',
  name: 'sections.customHtml.name',
  category: 'advanced',
  maxPerTemplate: 5,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    html: s.html({ label: 'sections.customHtml.settings.html', info: 'sections.customHtml.info' }),
    description: s.text({
      label: 'sections.customHtml.settings.description',
      info: 'sections.customHtml.settings.descriptionInfo',
      maxLength: 120,
    }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.customHtml.name' }],
  Component: ({ settings }) =>
    settings.html === null || settings.html.trim() === '' ? null : (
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
          <CustomHtml
            html={settings.html}
            title={settings.description ?? settings.heading ?? t('customHtml.title')}
          />
        </div>
      </section>
    ),
});
