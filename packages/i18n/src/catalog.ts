// The ICU message catalogs, shared by the admin and the storefront (tech stack §2). English is the
// source; other catalogs are translations with exactly the same keys, added as languages ship.
import en from './messages/en.json' with { type: 'json' };

/** The shape of every catalog: the source catalog's. */
export type Messages = typeof en;

export const SUPPORTED_LOCALES = ['en'] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** The locale the catalogs are written in. */
export const SOURCE_LOCALE: SupportedLocale = 'en';

export const MESSAGES: Readonly<Record<SupportedLocale, Messages>> = Object.freeze({ en });
