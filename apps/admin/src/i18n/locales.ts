// The admin's languages. It ships in English (product vision D1); development builds add the
// pseudo-locales, which check without translations that text is externalized, survives longer
// translations and lays out right-to-left (NFR-I18N-01, NFR-I18N-02).
import { type Messages, MESSAGES, SOURCE_LOCALE } from '@sb/i18n';

// A production build replaces import.meta.env.DEV with false and drops this import, together
// with the ICU parser it brings.
const pseudo = import.meta.env.DEV ? await import('@sb/i18n/pseudo') : null;

export const DEFAULT_LOCALE: string = SOURCE_LOCALE;

export const AVAILABLE_LOCALES: readonly string[] =
  pseudo === null ? [DEFAULT_LOCALE] : [DEFAULT_LOCALE, ...pseudo.PSEUDO_LOCALES];

/** The catalog of a locale, generated for a pseudo-locale. */
export function messagesFor(locale: string): Messages {
  return pseudo?.isPseudoLocale(locale) ? pseudo.pseudoLocalize(MESSAGES.en, locale) : MESSAGES.en;
}
