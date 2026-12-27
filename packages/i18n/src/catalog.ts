// The ICU message catalogs, shared by the admin and the storefront (tech stack §2). English is the
// source; the others are translations with exactly the same keys (`translations.ts` checks them).
import en from './messages/en.json' with { type: 'json' };

/** The shape of every catalog: the source catalog's. */
export type Messages = typeof en;

export const SUPPORTED_LOCALES = ['en', 'fa'] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** The locale the catalogs are written in. */
export const SOURCE_LOCALE = 'en' satisfies SupportedLocale;

/** The source on its own, for browsers, which load another language when it is asked for. */
export const SOURCE_MESSAGES: Messages = en;

/** The catalog for `locale` by its language: `fa` for `fa-IR`; the source where there is none. */
export function supportedLocale(locale: string | null | undefined): SupportedLocale {
  const language = locale?.split('-', 1)[0]?.toLowerCase();
  return SUPPORTED_LOCALES.find((supported) => supported === language) ?? SOURCE_LOCALE;
}
