// The admin's languages (product vision D1: English and Persian). English is part of the first
// load; another language is fetched when it is chosen. Development builds add the pseudo-locales,
// which check without translations that text is externalized, survives longer translations and lays
// out right-to-left (NFR-I18N-01, NFR-I18N-02).
import {
  type Messages,
  SOURCE_LOCALE,
  SOURCE_MESSAGES,
  SUPPORTED_LOCALES,
  supportedLocale,
} from '@sb/i18n';

// A production build replaces import.meta.env.DEV with false and drops this import, together
// with the ICU parser it brings.
const pseudo = import.meta.env.DEV ? await import('@sb/i18n/pseudo') : null;

export const AVAILABLE_LOCALES: readonly string[] = [
  ...SUPPORTED_LOCALES,
  ...(pseudo === null ? [] : pseudo.PSEUDO_LOCALES),
];

export interface Language {
  readonly locale: string;
  readonly messages: Messages;
}

export const SOURCE_LANGUAGE: Language = Object.freeze({
  locale: SOURCE_LOCALE,
  messages: SOURCE_MESSAGES,
});

/** The catalog of a locale, generated for a pseudo-locale. */
export async function loadLanguage(locale: string): Promise<Language> {
  if (pseudo?.isPseudoLocale(locale)) {
    return { locale, messages: pseudo.pseudoLocalize(SOURCE_MESSAGES, locale) };
  }
  const supported = supportedLocale(locale);
  if (supported === SOURCE_LOCALE) return SOURCE_LANGUAGE;
  const { default: messages } = await import('@sb/i18n/messages/fa');
  return { locale: supported, messages };
}

const KEY = 'sb.admin.locale';

export function rememberLocale(locale: string): void {
  try {
    localStorage.setItem(KEY, locale);
  } catch {
    // Storage may be disabled; the browser's language is used instead.
  }
}

/** What was chosen in this browser, or else the first of its languages that the admin speaks. */
export function preferredLocale(): string {
  try {
    const chosen = localStorage.getItem(KEY);
    if (chosen !== null && AVAILABLE_LOCALES.includes(chosen)) return chosen;
  } catch {
    // As above.
  }
  const spoken = navigator.languages.find((language) =>
    (SUPPORTED_LOCALES as readonly string[]).includes(language.split('-', 1)[0] ?? ''),
  );
  return supportedLocale(spoken);
}
