// A theme's text in the store's language (storefront §3, §14 Localization; P3.5.6): the theme's
// catalog of the store's language, or of the theme's default language, formatted as ICU messages.
// The pseudo-locales `en-XA` and `ar-XB` get the default catalog pseudo-localized, which shows
// without translations that a theme's text is externalized, holds longer text and lays out right
// to left (NFR-I18N-01, NFR-I18N-02); the playground uses them.
import { isPseudoLocale, pseudoLocalize } from '@sb/i18n/pseudo';
import type { ThemeDefinition } from '@sb/theme-sdk';
import { createTranslator } from 'use-intl/core';

import { logEvent } from '../log.ts';

export type ThemeText = (key: string, values?: Readonly<Record<string, string | number>>) => string;

const translators = new Map<string, ThemeText>();

/** The catalog a locale reads: its language's, else the theme's default one. */
function catalogOf(theme: ThemeDefinition, locale: string) {
  const fallback = theme.locales[theme.defaultLocale] ?? {};
  if (isPseudoLocale(locale)) return pseudoLocalize(fallback, locale);
  const { language } = new Intl.Locale(locale);
  return theme.locales[language] ?? fallback;
}

/**
 * Translates the theme's keys for a locale; one translator per theme version, locale and time
 * zone. A message that is missing or cannot be formatted is logged and shown as its key, which
 * the theme's tests prevent.
 */
export function themeText(
  theme: ThemeDefinition,
  { locale, timeZone }: { readonly locale: string; readonly timeZone: string },
): ThemeText {
  const cacheKey = `${theme.name}@${theme.version}:${locale}:${timeZone}`;
  const known = translators.get(cacheKey);
  if (known !== undefined) return known;
  const translate = createTranslator({
    locale,
    timeZone,
    messages: catalogOf(theme, locale),
    onError: (error) => {
      logEvent('warn', 'theme.text_failed', {
        theme: theme.name,
        version: theme.version,
        locale,
        code: error.code,
        message: error.originalMessage ?? error.message,
      });
    },
    getMessageFallback: ({ namespace, key }) =>
      namespace === undefined ? key : `${namespace}.${key}`,
  }) as unknown as ThemeText;
  translators.set(cacheKey, translate);
  return translate;
}
