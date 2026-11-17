// Messages of the platform's own pages, such as "store not found". They are in the platform's
// language; store pages will use the store's language and next-intl (P3), from the same catalogs.
import { MESSAGES, SOURCE_LOCALE } from '@sb/i18n';
import { createTranslator } from 'use-intl/core';

export const PLATFORM_LOCALE = SOURCE_LOCALE;

export const platformMessages = createTranslator({
  locale: PLATFORM_LOCALE,
  messages: MESSAGES.en,
  timeZone: 'UTC',
});
