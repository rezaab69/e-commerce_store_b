// The languages of the site. Each has pages of its own, `/en/...` and `/fa/...`; an address without
// a language leads to the one that the visitor's browser asks for.
import { textDirection } from '@sb/i18n';

export const LOCALES = ['en', 'fa'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const isLocale = (value: string | undefined): value is Locale =>
  LOCALES.some((locale) => locale === value);

export const directionOf = (locale: Locale): 'ltr' | 'rtl' => textDirection(locale);

/** The best of the site's languages for an `Accept-Language` header. */
export function preferredLocale(header: string | null): Locale {
  const wanted = (header ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...parameters] = part.trim().split(';');
      const quality = parameters.map((each) => /^\s*q=([\d.]+)\s*$/.exec(each)?.[1]).find(Boolean);
      return {
        language: tag.trim().split('-')[0]?.toLowerCase(),
        quality: quality === undefined ? 1 : Number(quality),
        index,
      };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const { language } of wanted) if (isLocale(language)) return language;
  return DEFAULT_LOCALE;
}

/** The address of a page in a language: `path` begins with `/` and has no language. */
export const localPath = (locale: Locale, path: string): string =>
  path === '/' ? `/${locale}` : `/${locale}${path}`;

/** The same page in another language. */
export function inLocale(pathname: string, locale: Locale): string {
  const [, first, ...rest] = pathname.split('/');
  const path = isLocale(first) ? rest : [first, ...rest].filter((part) => part !== undefined);
  return localPath(locale, `/${path.join('/')}`);
}
