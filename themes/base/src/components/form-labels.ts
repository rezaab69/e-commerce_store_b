import type { ShopperFormLabels } from '../client/shopper-form.tsx';
import { t } from '../text.ts';

/** What a form of the store says about itself, in the store's language. */
export function formLabels(form: 'contact' | 'newsletter'): ShopperFormLabels {
  return {
    sending: t('forms.sending'),
    sent: t(form === 'contact' ? 'forms.contactSent' : 'forms.newsletterSent'),
    invalid: t('forms.invalid'),
    limited: t('forms.limited'),
    failed: t('forms.failed'),
  };
}
