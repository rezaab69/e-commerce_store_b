import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  RichText,
  s,
} from '@sb/theme-sdk';

import { colorScheme } from '../settings.ts';

/** An image beside a heading, text and a button; on narrow screens the image comes first. */
export const imageWithText = defineSection({
  type: 'image-with-text',
  name: 'sections.imageWithText.name',
  category: 'content',
  settings: {
    image: s.image({ label: 'settings.image' }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 2_000 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    imagePosition: s.segmented({
      label: 'sections.imageWithText.settings.imagePosition',
      options: [
        { value: 'start', label: 'sections.imageWithText.settings.positions.start' },
        { value: 'end', label: 'sections.imageWithText.settings.positions.end' },
      ],
      default: 'start',
    }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    { name: 'sections.imageWithText.name' },
    {
      name: 'presets.story',
      settings: {
        heading: 'placeholders.storyHeading',
        text: 'placeholders.storyText',
        imagePosition: 'end',
        colorScheme: 'default',
      },
    },
  ],
  Component: ({ settings }) =>
    settings.image === null && settings.heading === null && settings.text === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width image-with-text" data-image-position={settings.imagePosition}>
          <div className="media image-with-text__media">
            <Image image={settings.image} sizes="(min-width: 48em) 50vw, 100vw" />
          </div>
          <div className="image-with-text__content">
            {settings.heading === null ? null : (
              <h2 {...editable('heading')}>{settings.heading}</h2>
            )}
            <RichText html={settings.text} className="rte" setting="text" />
            {settings.buttonLabel === null || settings.buttonLink === null ? null : (
              <Link to={settings.buttonLink} className="button" setting="buttonLabel">
                {settings.buttonLabel}
              </Link>
            )}
          </div>
        </div>
      </section>
    ),
  styles: css`
    .image-with-text {
      display: grid;
      gap: 2rem;
      align-items: center;
    }
    .image-with-text__content {
      display: grid;
      gap: 1rem;
      justify-items: start;
    }
    .image-with-text__content > * {
      margin: 0;
    }
    @media (min-width: 48em) {
      .image-with-text {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 3rem;
      }
      .image-with-text[data-image-position='end'] .image-with-text__media {
        order: 2;
      }
    }
  `,
});
