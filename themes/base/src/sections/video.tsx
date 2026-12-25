import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Image,
  s,
  videoEmbed,
} from '@sb/theme-sdk';

import { OnRequestFrame } from '../client/on-request-frame.tsx';
import { onRequestStyles } from '../components/on-request.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** A video of YouTube or Vimeo, loaded once a shopper presses play. */
export const video = defineSection({
  type: 'video',
  name: 'sections.video.name',
  category: 'content',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    video: s.videoUrl({ label: 'sections.video.settings.video' }),
    description: s.text({
      label: 'sections.video.settings.description',
      info: 'sections.video.settings.descriptionInfo',
      maxLength: 160,
    }),
    poster: s.image({ label: 'sections.video.settings.poster' }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.video.name' }],
  Component: ({ settings }) => {
    const embed = videoEmbed(settings.video);
    if (embed === null) return null;
    return (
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
          <OnRequestFrame
            src={embed.player}
            title={settings.description ?? settings.heading ?? t('video.title')}
            button={t('video.play')}
            note={t('video.note', { host: new URL(embed.page).hostname.replace('www.', '') })}
            poster={
              <Image image={settings.poster} sizes="(min-width: 80rem) 80rem, 100vw" decorative />
            }
          />
          <noscript>
            <a href={embed.page}>{t('video.watch')}</a>
          </noscript>
        </div>
      </section>
    );
  },
  styles: css`
    ${onRequestStyles}
  `,
});
