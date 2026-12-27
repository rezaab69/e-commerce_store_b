// The storefront's own text, from the shared ICU catalogs: the platform's pages, and what the
// runtime adds to store pages (the primitives' labels, the draft placeholder). A store's language
// picks the catalog; one the platform does not translate yet falls back to the source language,
// and the page's `lang` says which language its text is in.
import { MESSAGES, type SupportedLocale, supportedLocale } from '@sb/i18n';
import { createTranslator } from 'use-intl/core';

function translator(catalog: SupportedLocale) {
  return createTranslator({ locale: catalog, messages: MESSAGES[catalog], timeZone: 'UTC' });
}

export type Translator = ReturnType<typeof translator>;

/** A translator over the catalog of `locale` (see `supportedLocale`). */
export function translatorFor(locale: string | null): Translator {
  return translator(supportedLocale(locale));
}
