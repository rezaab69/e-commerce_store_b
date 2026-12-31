// The season's pictures across the page (P5-WP10), one or several to swipe through. They never move by
// themselves: a shopper reads at their own pace (WCAG 2.2.2), and nobody misses the second one, since
// its dots say that it is there.
import { colorScheme } from '@sb/theme-base/kit';
import {
  Block,
  css,
  currentStore,
  defineBlock,
  defineSection,
  editable,
  editableAttributes,
  Image,
  Link,
  RichText,
  s,
} from '@sb/theme-sdk';
import type { CSSProperties } from 'react';

import { Slides } from '../client/slides.tsx';
import { t } from '../text.ts';

const slide = defineBlock({
  type: 'campaign-slide',
  name: 'blocks.campaignSlide.name',
  settings: {
    image: s.image({ label: 'settings.image', info: 'blocks.campaignSlide.settings.imageInfo' }),
    phoneImage: s.image({
      label: 'blocks.campaignSlide.settings.phoneImage',
      info: 'blocks.campaignSlide.settings.phoneImageInfo',
    }),
    kicker: s.text({ label: 'settings.kicker', maxLength: 60 }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    secondLabel: s.text({ label: 'settings.secondLabel', maxLength: 40 }),
    secondLink: s.link({ label: 'settings.secondLink' }),
  },
});

export const campaign = defineSection({
  type: 'campaign',
  name: 'sections.campaign.name',
  category: 'banners',
  maxPerTemplate: 2,
  blocks: [slide],
  maxBlocks: 5,
  settings: {
    layout: s.segmented({
      label: 'sections.campaign.settings.layout',
      options: [
        { value: 'over', label: 'sections.campaign.settings.layouts.over' },
        { value: 'beside', label: 'sections.campaign.settings.layouts.beside' },
      ],
      default: 'over',
    }),
    shade: s.range({
      label: 'sections.campaign.settings.shade',
      info: 'sections.campaign.settings.shadeInfo',
      min: 50,
      max: 90,
      step: 5,
      unit: '%',
      default: 65,
    }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    { name: 'sections.campaign.name', blocks: [{ type: 'campaign-slide' }] },
    {
      name: 'presets.season',
      blocks: [
        {
          type: 'campaign-slide',
          settings: {
            kicker: 'placeholders.seasonKicker',
            heading: 'placeholders.heroHeading',
            text: 'placeholders.heroText',
            buttonLabel: 'placeholders.button',
            buttonLink: { type: 'collections' },
          },
        },
        {
          type: 'campaign-slide',
          settings: {
            heading: 'placeholders.storyHeading',
            text: 'placeholders.storyText',
          },
        },
      ],
    },
  ],
  Component: ({ settings, blocks }) =>
    blocks.length === 0 ? null : (
      <section
        className="campaign"
        data-layout={settings.layout}
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
        style={{ '--shade': `${String(settings.shade)}%` } as CSSProperties}
        aria-label={t('campaign.name')}
      >
        <Slides
          labels={{
            previous: t('rail.previous'),
            next: t('rail.next'),
            slides: blocks.map((_, index) =>
              t('campaign.show', { number: index + 1, count: blocks.length }),
            ),
          }}
        >
          {blocks.map((block, index) => {
            const {
              image,
              phoneImage,
              kicker,
              heading,
              text,
              buttonLabel,
              buttonLink,
              secondLabel,
              secondLink,
            } = block.settings;
            const priority = index === 0;
            return (
              <Block key={block.id} block={block} className="campaign__slide">
                {image === null && phoneImage === null ? null : (
                  <div
                    className="campaign__picture"
                    data-both={phoneImage !== null && image !== null ? '' : undefined}
                  >
                    <Image
                      image={image ?? phoneImage}
                      sizes="100vw"
                      priority={priority}
                      decorative
                    />
                    {phoneImage === null || image === null ? null : (
                      // Lazy: a wide screen, which does not show it, then does not ask for it.
                      <Image image={phoneImage} sizes="100vw" decorative />
                    )}
                  </div>
                )}
                <div
                  className="page-width campaign__words"
                  data-plain={image === null && phoneImage === null ? '' : undefined}
                >
                  {kicker === null ? null : (
                    <p className="kicker" {...editable('kicker')}>
                      {kicker}
                    </p>
                  )}
                  <h2 className="campaign__heading" {...editable('heading')}>
                    {heading ?? t('hero.welcome', { store: currentStore().name })}
                  </h2>
                  <RichText html={text} className="rte" setting="text" />
                  <p className="campaign__buttons">
                    {buttonLabel === null || buttonLink === null ? null : (
                      <Link to={buttonLink} className="button" setting="buttonLabel">
                        {buttonLabel}
                      </Link>
                    )}
                    {secondLabel === null || secondLink === null ? null : (
                      <Link to={secondLink} className="quiet-link" setting="secondLabel">
                        {secondLabel}
                      </Link>
                    )}
                  </p>
                </div>
              </Block>
            );
          })}
        </Slides>
      </section>
    ),
  styles: css`
    .campaign {
      position: relative;
    }
    .slides__track {
      display: grid;
      grid-auto-columns: 100%;
      grid-auto-flow: column;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
    }
    .slides__track::-webkit-scrollbar {
      display: none;
    }
    .slides__track > * {
      scroll-snap-align: start;
      scroll-snap-stop: always;
    }
    .campaign__slide {
      position: relative;
      display: grid;
      min-block-size: min(38rem, 78svh);
    }
    .campaign__picture {
      isolation: isolate;
      overflow: hidden;
    }
    .campaign__picture img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    .campaign__picture[data-both] > :last-child {
      display: none;
    }
    .campaign__words {
      display: grid;
      align-content: center;
      justify-items: start;
      gap: 1rem;
      inline-size: 100%;
      padding-block: 4rem;
    }
    .campaign__words > * {
      max-inline-size: 34rem;
      margin: 0;
    }
    .campaign__heading {
      font-size: clamp(2.25rem, 1.25rem + 4.2vw, 4.75rem);
      line-height: 1.06;
      letter-spacing: var(--track-tight);
    }
    .campaign__buttons {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem 2rem;
      margin-block-start: 0.5rem;
    }
    .campaign__buttons:empty {
      display: none;
    }

    /* Words over the picture: white on a shade that is dark enough under any photograph. */
    .campaign[data-layout='over'] .campaign__slide > * {
      grid-area: 1 / 1;
    }
    .campaign[data-layout='over'] .campaign__picture {
      position: absolute;
      inset: 0;
    }
    .campaign[data-layout='over'] .campaign__picture::after {
      position: absolute;
      inset: 0;
      background-image: linear-gradient(
        to top,
        rgb(16 8 10 / var(--shade)),
        rgb(16 8 10 / calc(var(--shade) * 0.6)) 45%,
        rgb(16 8 10 / 0) 95%
      );
      content: '';
    }
    .campaign[data-layout='over'] .campaign__words:not([data-plain]) {
      position: relative;
      z-index: 1;
      align-content: end;
      --c-fg: #ffffff;
      --c-accent: #ffffff;
      --c-on-accent: #1c1416;
      color: #ffffff;
      text-shadow: 0 0 1.5rem rgb(16 8 10 / 0.35);
    }
    .campaign[data-layout='over'] .button {
      text-shadow: none;
    }
    @media (min-width: 60em) {
      /* Also from where the lines begin. */
      .campaign[data-layout='over'] .campaign__picture::before {
        position: absolute;
        inset-block: 0;
        inset-inline: 0 35%;
        z-index: 1;
        background-image: linear-gradient(
          var(--from-start, to right),
          rgb(16 8 10 / calc(var(--shade) * 0.55)),
          rgb(16 8 10 / 0)
        );
        content: '';
      }
      [dir='rtl'] .campaign {
        --from-start: to left;
      }
      .campaign[data-layout='over'] .campaign__slide {
        min-block-size: min(50rem, 82svh);
      }
      .campaign[data-layout='over'] .campaign__words {
        padding-block: 5.5rem;
      }
    }

    /* Beside it, on the section's own color. */
    .campaign[data-layout='beside'] .campaign__picture {
      aspect-ratio: 4 / 5;
      max-block-size: 70svh;
      inline-size: 100%;
    }
    @media (min-width: 48em) {
      .campaign[data-layout='beside'] .campaign__slide {
        grid-template-columns: 1fr 1fr;
      }
      .campaign[data-layout='beside'] .campaign__picture {
        order: 1;
        max-block-size: none;
        min-block-size: 100%;
      }
    }
    @media (max-width: 47.99em) {
      .campaign__picture[data-both] > :first-child {
        display: none;
      }
      .campaign__picture[data-both] > :last-child {
        display: block;
      }
    }

    .slides__controls {
      position: absolute;
      inset-block-end: 1rem;
      inset-inline: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .slides__controls > * {
      pointer-events: auto;
    }
    .slides__dots {
      display: flex;
    }
    .slides__dot {
      display: grid;
      place-items: center;
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      cursor: pointer;
    }
    .slides__dot::before {
      inline-size: 1.75rem;
      block-size: 2px;
      background-color: currentColor;
      content: '';
      opacity: 0.55;
      transition:
        opacity 0.2s ease,
        block-size 0.2s ease;
    }
    .slides__dot[aria-current='true']::before {
      block-size: 4px;
      opacity: 1;
    }
    .campaign[data-layout='over']:has(.campaign__picture) .slides__controls {
      color: #ffffff;
    }
    @media (min-width: 60em) {
      .slides__controls {
        justify-content: flex-end;
        inset-block-end: 2rem;
        padding-inline: max(var(--gutter), calc((100vw - var(--page-width)) / 2 + var(--gutter)));
      }
      /* Under the words, whose color is known, and not on the picture. */
      .campaign[data-layout='beside'] .slides__controls {
        justify-content: flex-start;
      }
    }
  `,
});
