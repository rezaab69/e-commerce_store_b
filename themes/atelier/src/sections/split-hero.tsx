import { colorScheme } from '@sb/theme-base/kit';
import {
  css,
  currentStore,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  RichText,
  s,
} from '@sb/theme-sdk';

import { t } from '../text.ts';

/** Two tall pictures side by side with the words between them, as a magazine opens. */
export const splitHero = defineSection({
  type: 'split-hero',
  name: 'sections.splitHero.name',
  category: 'banners',
  settings: {
    image: s.image({ label: 'sections.splitHero.settings.firstImage' }),
    secondImage: s.image({ label: 'sections.splitHero.settings.secondImage' }),
    kicker: s.text({ label: 'sections.splitHero.settings.kicker', maxLength: 60 }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    { name: 'sections.splitHero.name' },
    {
      name: 'presets.season',
      settings: {
        kicker: 'placeholders.seasonKicker',
        heading: 'placeholders.heroHeading',
        text: 'placeholders.heroText',
        buttonLabel: 'placeholders.button',
        buttonLink: { type: 'collections' },
      },
    },
  ],
  Component: ({ settings }) => (
    <section
      className="split-hero"
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme' })}
    >
      {settings.image === null ? null : (
        <div className="split-hero__media">
          <Image image={settings.image} sizes="(min-width: 60em) 33vw, 50vw" priority decorative />
        </div>
      )}
      <div className="split-hero__words">
        {settings.kicker === null ? null : (
          <p className="split-hero__kicker" {...editable('kicker')}>
            {settings.kicker}
          </p>
        )}
        <h2 className="h1" {...editable('heading')}>
          {settings.heading ?? t('hero.welcome', { store: currentStore().name })}
        </h2>
        <RichText html={settings.text} className="rte" setting="text" />
        {settings.buttonLabel === null || settings.buttonLink === null ? null : (
          <Link to={settings.buttonLink} className="button" setting="buttonLabel">
            {settings.buttonLabel}
          </Link>
        )}
      </div>
      {settings.secondImage === null ? null : (
        <div className="split-hero__media">
          <Image image={settings.secondImage} sizes="(min-width: 60em) 33vw, 50vw" decorative />
        </div>
      )}
    </section>
  ),
  styles: css`
    .split-hero {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
    }
    .split-hero__words {
      grid-column: 1 / -1;
      display: grid;
      gap: 1.25rem;
      align-content: center;
      justify-items: center;
      padding-block: var(--space);
      padding-inline: var(--gutter);
      text-align: center;
    }
    .split-hero__words > * {
      margin: 0;
      max-inline-size: 32rem;
    }
    .split-hero__kicker {
      font-size: 0.875rem;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    .split-hero__media {
      aspect-ratio: 4 / 5;
      overflow: hidden;
    }
    .split-hero__media img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    @media (min-width: 60em) {
      .split-hero {
        grid-auto-flow: column;
      }
      .split-hero__words {
        grid-column: auto;
      }
    }
  `,
});
