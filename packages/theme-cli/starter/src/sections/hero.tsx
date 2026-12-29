import {
  css,
  currentStore,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  s,
} from '@sb/theme-sdk';

import { t } from '../text.ts';

export const hero = defineSection({
  type: 'hero',
  name: 'sections.hero',
  category: 'banners',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.textarea({ label: 'settings.text', maxLength: 500 }),
    image: s.image({ label: 'settings.image' }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    colorScheme: s.colorScheme({ label: 'settings.colorScheme', default: 'surface' }),
  },
  // The text of a preset is a key of locales/: a store gets it in its own language.
  presets: [
    {
      name: 'sections.hero',
      settings: { heading: 'placeholders.heroHeading', text: 'placeholders.heroText' },
    },
  ],
  Component: ({ settings }) => (
    <section
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme' })}
    >
      <div className="wrap hero">
        <div className="stack">
          <h1 {...editable('heading')}>
            {settings.heading ?? t('hero.welcome', { store: currentStore().name })}
          </h1>
          {settings.text === null ? null : <p {...editable('text')}>{settings.text}</p>}
          {settings.buttonLabel === null || settings.buttonLink === null ? null : (
            <Link to={settings.buttonLink} className="button">
              <span {...editable('buttonLabel')}>{settings.buttonLabel}</span>
            </Link>
          )}
        </div>
        {settings.image === null ? null : (
          <Image image={settings.image} sizes="(min-width: 48em) 50vw, 100vw" priority />
        )}
      </div>
    </section>
  ),
  styles: css`
    .hero {
      display: grid;
      gap: 2rem;
      align-items: center;
      padding-block: 4rem;
    }
    .hero h1 {
      font-size: clamp(2rem, 6vw, 3.5rem);
    }
    @media (min-width: 48em) {
      .hero:has(img) {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
});
