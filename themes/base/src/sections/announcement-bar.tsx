import { css, defineSection, editable, editableAttributes, Link, s } from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

/** A short message above the header, such as free shipping, optionally a link. */
export const announcementBar = defineSection({
  type: 'announcement-bar',
  name: 'sections.announcementBar.name',
  category: 'banners',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: {
    text: s.text({ label: 'settings.text', maxLength: 150 }),
    link: s.link({ label: 'settings.link' }),
    colorScheme: colorScheme('accent'),
  },
  presets: [{ name: 'sections.announcementBar.name' }],
  Component: ({ settings }) =>
    settings.text === null ? null : (
      <div
        className="announcement"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <p
          className="page-width announcement__text"
          {...(settings.link === null ? editable('text') : {})}
        >
          {settings.link === null ? (
            settings.text
          ) : (
            <Link to={settings.link} setting="text">
              {settings.text}
            </Link>
          )}
        </p>
      </div>
    ),
  styles: css`
    .announcement__text {
      margin: 0;
      padding-block: 0.5rem;
      font-size: 0.875rem;
      text-align: center;
    }
  `,
});
