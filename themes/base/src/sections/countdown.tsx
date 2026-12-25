import {
  css,
  defineSection,
  editable,
  editableAttributes,
  formatDate,
  Link,
  s,
} from '@sb/theme-sdk';

import { Countdown } from '../client/countdown.tsx';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** The time left until an offer ends or a product comes out. */
export const countdown = defineSection({
  type: 'countdown',
  name: 'sections.countdown.name',
  category: 'banners',
  maxPerTemplate: 2,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    endsAt: s.dateTime({ label: 'sections.countdown.settings.endsAt' }),
    over: s.text({ label: 'sections.countdown.settings.over', maxLength: 160 }),
    buttonLabel: s.text({ label: 'settings.buttonLabel', maxLength: 40 }),
    buttonLink: s.link({ label: 'settings.buttonLink' }),
    colorScheme: colorScheme('accent'),
  },
  presets: [
    {
      name: 'sections.countdown.name',
      settings: { heading: 'placeholders.countdownHeading' },
    },
  ],
  Component: ({ settings }) =>
    settings.endsAt === null ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width countdown-section">
          {settings.heading === null ? null : <h2 {...editable('heading')}>{settings.heading}</h2>}
          <Countdown
            until={settings.endsAt}
            over={settings.over ?? t('countdown.over')}
            labels={{
              days: t('countdown.days'),
              hours: t('countdown.hours'),
              minutes: t('countdown.minutes'),
              seconds: t('countdown.seconds'),
            }}
          />
          <p>{t('countdown.until', { date: formatDate(settings.endsAt) })}</p>
          {settings.buttonLabel === null || settings.buttonLink === null ? null : (
            <Link to={settings.buttonLink} className="button" setting="buttonLabel">
              {settings.buttonLabel}
            </Link>
          )}
        </div>
      </section>
    ),
  styles: css`
    .countdown-section {
      display: grid;
      gap: 1rem;
      justify-items: center;
      text-align: center;
    }
    .countdown-section > * {
      margin: 0;
    }
    .countdown {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      justify-content: center;
    }
    .countdown__part {
      display: grid;
      min-inline-size: 4.5rem;
      padding: 0.5rem;
      border: 1px solid var(--c-border);
      border-radius: var(--radius);
    }
    .countdown__part dt {
      order: 1;
      font-size: 0.875rem;
    }
    .countdown__part dd {
      margin: 0;
      font-size: 1.75rem;
      font-weight: var(--heading-weight);
      font-variant-numeric: tabular-nums;
    }
  `,
});
