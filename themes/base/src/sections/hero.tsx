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

import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/**
 * A large image with a heading, text and a button over it. Its image is the page's largest above
 * the fold when it comes first, so it loads with priority (storefront §14 Performance).
 */
export const hero = defineSection({
  type: 'hero',
  name: 'sections.hero.name',
  category: 'banners',
  settings: {
    image: s.image({ label: 'settings.image' }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    height: s.segmented({
      label: 'sections.hero.settings.height',
      options: [
        { value: 'small', label: 'sections.hero.settings.heights.small' },
        { value: 'medium', label: 'sections.hero.settings.heights.medium' },
        { value: 'large', label: 'sections.hero.settings.heights.large' },
      ],
      default: 'medium',
    }),
    alignment: s.alignment({ label: 'settings.alignment', default: 'center' }),
    overlay: s.range({
      label: 'sections.hero.settings.overlay',
      min: 0,
      max: 80,
      step: 10,
      unit: '%',
      default: 40,
    }),
    colorScheme: colorScheme('inverse'),
  },
  presets: [
    { name: 'sections.hero.name' },
    {
      name: 'presets.heroLarge',
      settings: {
        heading: 'placeholders.heroHeading',
        text: 'placeholders.heroText',
        height: 'large',
        alignment: 'start',
        buttonLabel: 'placeholders.button',
        buttonLink: { type: 'collections' },
      },
    },
    {
      name: 'presets.promo',
      settings: {
        heading: 'placeholders.promoHeading',
        text: 'placeholders.promoText',
        height: 'small',
        colorScheme: 'accent',
        buttonLabel: 'placeholders.button',
        buttonLink: { type: 'collections' },
      },
    },
  ],
  Component: ({ settings }) => (
    <section
      className="hero"
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme', 'data-alignment': 'alignment' })}
      data-height={settings.height}
      data-alignment={settings.alignment}
      data-image={settings.image === null ? undefined : ''}
    >
      <div className="hero__media">
        <Image image={settings.image} sizes="100vw" priority decorative />
        <div className="hero__overlay" style={{ opacity: settings.overlay / 100 }} />
      </div>
      <div className="page-width hero__content">
        <h2 className="h1" {...editable('heading')}>
          {settings.heading ?? t('hero.welcome', { store: currentStore().name })}
        </h2>
        <RichText html={settings.text} className="rte hero__text" setting="text" />
        {settings.buttonLabel === null || settings.buttonLink === null ? null : (
          <Link to={settings.buttonLink} className="button" setting="buttonLabel">
            {settings.buttonLabel}
          </Link>
        )}
      </div>
    </section>
  ),
  styles: css`
    .hero {
      position: relative;
      display: grid;
      align-items: center;
      overflow: hidden;
      min-block-size: 20rem;
    }
    .hero[data-height='medium'] {
      min-block-size: 28rem;
    }
    .hero[data-height='large'] {
      min-block-size: 36rem;
    }
    .hero__media,
    .hero__content {
      grid-area: 1 / 1;
    }
    .hero__media {
      position: relative;
      align-self: stretch;
    }
    .hero__media img {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    .hero__overlay {
      position: absolute;
      inset: 0;
      background-color: var(--c-bg);
    }
    .hero:not([data-image]) .hero__overlay {
      display: none;
    }
    .hero__content {
      position: relative;
      display: grid;
      gap: 1rem;
      justify-items: start;
      inline-size: 100%;
      padding-block: var(--space);
    }
    .hero[data-alignment='center'] .hero__content {
      justify-items: center;
    }
    .hero[data-alignment='end'] .hero__content {
      justify-items: end;
    }
    .hero__content > * {
      max-inline-size: 40rem;
      margin: 0;
    }
  `,
});
