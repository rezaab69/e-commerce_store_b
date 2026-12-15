// The storefront's own text, from the shared ICU catalogs: the platform's pages, and what the
// runtime adds to store pages (the primitives' labels, the draft placeholder). A store's language
// picks the catalog; one the platform does not translate yet falls back to the source language,
// and the page's `lang` says which language its text is in.
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@sb/i18n';
import { createTranslator } from 'use-intl/core';

/** The catalog for a locale: its language's, or the source language's. */
export function catalogLocale(locale: string | null): SupportedLocale {
  const language = locale?.split('-')[0]?.toLowerCase();
  return SUPPORTED_LOCALES.find((supported) => supported === language) ?? SOURCE_LOCALE;
}

function translator(catalog: SupportedLocale) {
  return createTranslator({ locale: catalog, messages: MESSAGES[catalog], timeZone: 'UTC' });
}

export type Translator = ReturnType<typeof translator>;

/** A translator over the catalog of `locale` (see `catalogLocale`). */
export function translatorFor(locale: string | null): Translator {
  return translator(catalogLocale(locale));
}
