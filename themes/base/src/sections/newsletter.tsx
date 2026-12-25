import { css, defineSection, editable, editableAttributes, RichText, s } from '@sb/theme-sdk';
import { SHOPPER_FORM_PATHS } from '@sb/theme-sdk/client';

import { FormField, ShopperForm } from '../client/shopper-form.tsx';
import { formLabels } from '../components/form-labels.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** A sign-up for the store's emails, which records the shopper's consent (CNT-006, CUS-003). */
export const newsletter = defineSection({
  type: 'newsletter',
  name: 'sections.newsletter.name',
  category: 'contact',
  // Beside the footer too, on every page.
  templates: [
    'index',
    'product',
    'collection',
    'page',
    'blog',
    'article',
    'password',
    'group.footer',
  ],
  maxPerTemplate: 1,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 500 }),
    colorScheme: colorScheme('surface'),
  },
  presets: [
    {
      name: 'sections.newsletter.name',
      settings: {
        heading: 'placeholders.newsletterHeading',
        text: 'placeholders.newsletterText',
      },
    },
  ],
  Component: ({ settings }) => (
    <section
      className="section"
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme' })}
    >
      <div className="page-width newsletter">
        {settings.heading === null ? null : <h2 {...editable('heading')}>{settings.heading}</h2>}
        <RichText html={settings.text} className="rte" setting="text" />
        <ShopperForm
          action={SHOPPER_FORM_PATHS.newsletter}
          className="newsletter__form"
          labels={formLabels('newsletter')}
          submit={t('forms.subscribe')}
        >
          <FormField
            name="email"
            label={t('forms.email')}
            type="email"
            autoComplete="email"
            maxLength={254}
            labelHidden
          />
        </ShopperForm>
        <p className="newsletter__note">{t('forms.newsletterNote')}</p>
      </div>
    </section>
  ),
  styles: css`
    .newsletter {
      display: grid;
      gap: 1rem;
      justify-items: center;
      text-align: center;
    }
    .newsletter > * {
      margin: 0;
    }
    .newsletter__form {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      justify-content: center;
      inline-size: min(100%, 32rem);
    }
    .newsletter__form .field {
      flex: 1 1 14rem;
    }
    .newsletter__form .form-status {
      flex-basis: 100%;
    }
    .newsletter__note {
      font-size: 0.875rem;
    }
  `,
});
