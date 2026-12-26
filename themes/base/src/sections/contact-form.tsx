import { css, defineSection, editable, editableAttributes, RichText, s } from '@sb/theme-sdk';
import { SHOPPER_FORM_PATHS } from '@sb/theme-sdk/client';

import { FormField, ShopperForm } from '../client/shopper-form.tsx';
import { formLabels } from '../components/form-labels.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** A form that emails the store (CNT-006). */
export const contactForm = defineSection({
  type: 'contact-form',
  name: 'sections.contactForm.name',
  category: 'contact',
  maxPerTemplate: 1,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    colorScheme: colorScheme(),
  },
  presets: [
    {
      name: 'sections.contactForm.name',
      settings: { heading: 'placeholders.contactHeading', text: 'placeholders.contactText' },
    },
  ],
  Component: ({ settings }) => (
    <section
      className="section"
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme' })}
    >
      <div className="page-width page-content">
        {settings.heading === null ? null : <h2 {...editable('heading')}>{settings.heading}</h2>}
        <RichText html={settings.text} className="rte" setting="text" />
        <ShopperForm
          action={SHOPPER_FORM_PATHS.contact}
          className="shopper-form"
          labels={formLabels('contact')}
          submit={t('forms.send')}
        >
          <FormField name="name" label={t('forms.name')} autoComplete="name" maxLength={120} />
          <FormField
            name="email"
            label={t('forms.email')}
            type="email"
            autoComplete="email"
            maxLength={254}
          />
          <FormField
            name="message"
            label={t('forms.message')}
            type="textarea"
            autoComplete="off"
            maxLength={5_000}
          />
        </ShopperForm>
      </div>
    </section>
  ),
  styles: css`
    .shopper-form {
      display: grid;
      gap: 1rem;
      justify-items: start;
      margin-block-start: 1.5rem;
    }
    .shopper-form .field {
      inline-size: 100%;
    }
    .form-status {
      margin: 0;
      font-weight: 600;
    }
    .form-status:empty {
      display: none;
    }
  `,
});
