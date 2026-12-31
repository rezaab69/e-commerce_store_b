import { colorScheme } from '@sb/theme-base/kit';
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

/** A page of a magazine: two pictures, one over the other's corner, and the words beside them. */
export const editorial = defineSection({
  type: 'editorial',
  name: 'sections.editorial.name',
  category: 'content',
  maxPerTemplate: 4,
  settings: {
    image: s.image({ label: 'sections.editorial.settings.firstImage' }),
    secondImage: s.image({ label: 'sections.editorial.settings.secondImage' }),
    kicker: s.text({ label: 'settings.kicker', maxLength: 60 }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 2_000 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    mirrored: s.checkbox({ label: 'settings.mirrored' }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.editorial.name',
      settings: { heading: 'placeholders.storyHeading', text: 'placeholders.storyText' },
    },
  ],
  Component: ({ settings }) => {
    const { image, secondImage, heading, text } = settings;
    if (image === null && secondImage === null && heading === null && text === null) return null;
    return (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div
          className="page-width editorial"
          data-mirrored={settings.mirrored ? '' : undefined}
          data-words={image === null && secondImage === null ? '' : undefined}
        >
          {image === null && secondImage === null ? null : (
            <div
              className="editorial__pictures"
              data-both={image !== null && secondImage !== null ? '' : undefined}
            >
              <Image image={image ?? secondImage} sizes="(min-width: 48em) 40vw, 80vw" />
              {image === null ? null : (
                <Image image={secondImage} sizes="(min-width: 48em) 22vw, 45vw" />
              )}
            </div>
          )}
          <div className="editorial__words">
            {settings.kicker === null ? null : (
              <p className="kicker" {...editable('kicker')}>
                {settings.kicker}
              </p>
            )}
            {heading === null ? null : (
              <h2 className="h1" {...editable('heading')}>
                {heading}
              </h2>
            )}
            <RichText html={text} className="rte" setting="text" />
            {settings.buttonLabel === null || settings.buttonLink === null ? null : (
              <Link to={settings.buttonLink} className="quiet-link" setting="buttonLabel">
                {settings.buttonLabel}
              </Link>
            )}
          </div>
        </div>
      </section>
    );
  },
  styles: css`
    .editorial {
      display: grid;
      gap: 2.5rem;
      align-items: center;
    }
    .editorial__pictures {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      align-items: end;
    }
    .editorial__pictures > img {
      grid-area: 1 / 1 / 2 / -1;
      inline-size: 100%;
      aspect-ratio: 4 / 5;
      object-fit: cover;
      border-radius: var(--radius);
    }
    .editorial__pictures[data-both] > :first-child {
      grid-column: 1 / 11;
      margin-block-end: 4rem;
    }
    .editorial__pictures[data-both] > :last-child {
      grid-column: 7 / -1;
      aspect-ratio: 3 / 4;
      outline: 0.75rem solid var(--c-bg);
    }
    .editorial__words {
      display: grid;
      gap: 1.25rem;
      justify-items: start;
      max-inline-size: 32rem;
    }
    .editorial__words > * {
      margin: 0;
    }
    .editorial[data-words] {
      justify-items: center;
      text-align: center;
    }
    .editorial[data-words] .editorial__words {
      justify-items: center;
    }
    @media (min-width: 60em) {
      .editorial:not([data-words]) {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 6rem;
      }
      .editorial[data-mirrored] .editorial__pictures {
        order: 1;
      }
    }
  `,
});
