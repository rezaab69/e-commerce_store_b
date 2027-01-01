import {
  Block,
  css,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Link,
  type ResolvedLink,
  s,
} from '@sb/theme-sdk';
import type { ReactNode } from 'react';

import { colorScheme } from '../settings.ts';

/** One more message beside the first (1.16.0). */
const announcement = defineBlock({
  type: 'announcement',
  name: 'blocks.announcement.name',
  settings: {
    text: s.text({ label: 'settings.text', maxLength: 150 }),
    link: s.link({ label: 'settings.link' }),
  },
});

function Message({
  text,
  link,
}: {
  readonly text: string | null;
  readonly link: ResolvedLink | null;
}): ReactNode {
  return link === null ? (
    text
  ) : (
    <Link to={link} setting="text">
      {text}
    </Link>
  );
}

/** Short messages above the header, such as free shipping, each optionally a link. */
export const announcementBar = defineSection({
  type: 'announcement-bar',
  name: 'sections.announcementBar.name',
  category: 'banners',
  templates: ['group.header'],
  maxPerTemplate: 1,
  blocks: [announcement],
  settings: {
    text: s.text({ label: 'settings.text', maxLength: 150 }),
    link: s.link({ label: 'settings.link' }),
    colorScheme: colorScheme('accent'),
  },
  presets: [
    { name: 'sections.announcementBar.name' },
    {
      name: 'presets.announcements',
      settings: { text: 'placeholders.announcement' },
      blocks: [
        { type: 'announcement', settings: { text: 'placeholders.announcement' } },
        { type: 'announcement', settings: { text: 'placeholders.announcement' } },
      ],
    },
  ],
  Component: ({ settings, blocks }) =>
    settings.text === null && blocks.length === 0 ? null : (
      <div
        className="announcement"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        {blocks.length === 0 ? (
          <p
            className="page-width announcement__text"
            {...(settings.link === null ? editable('text') : {})}
          >
            <Message text={settings.text} link={settings.link} />
          </p>
        ) : (
          <ul className="page-width announcement__list">
            {settings.text === null ? null : (
              <li {...(settings.link === null ? editable('text') : {})}>
                <Message text={settings.text} link={settings.link} />
              </li>
            )}
            {blocks.map((block) => (
              <Block key={block.id} block={block} as="li">
                <span {...(block.settings.link === null ? editable('text') : {})}>
                  <Message text={block.settings.text} link={block.settings.link} />
                </span>
              </Block>
            ))}
          </ul>
        )}
      </div>
    ),
  styles: css`
    .announcement__text {
      margin: 0;
      padding-block: 0.5rem;
      font-size: 0.875rem;
      text-align: center;
    }
    .announcement__list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 2.5rem;
      justify-content: center;
      margin-block: 0;
      padding-block: 0.5rem;
      font-size: 0.875rem;
      list-style: none;
    }
  `,
});
