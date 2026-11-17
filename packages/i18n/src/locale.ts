// Locales and text direction (NFR-I18N-01, NFR-I18N-02). Everything here relies on the
// engine's Intl data, which Node.js (full ICU) and every supported browser carry.

export type TextDirection = 'ltr' | 'rtl';

// ISO 15924 codes of the scripts written from right to left.
const RIGHT_TO_LEFT_SCRIPTS: ReadonlySet<string> = new Set([
  'Adlm',
  'Arab',
  'Aran',
  'Hebr',
  'Mand',
  'Mend',
  'Nkoo',
  'Rohg',
  'Samr',
  'Syrc',
  'Thaa',
  'Yezi',
]);

/** The canonical form of a well-formed BCP 47 language tag, such as `en-GB`; otherwise `null`. */
export function canonicalLocale(tag: string): string | null {
  try {
    return new Intl.Locale(tag).toString();
  } catch {
    return null;
  }
}

/**
 * The direction a locale is written in. It follows the locale's script, so `az` (Latin) is
 * left-to-right and `az-Arab` right-to-left.
 *
 * @throws {RangeError} when `locale` is not a well-formed language tag.
 */
export function textDirection(locale: string): TextDirection {
  const { script } = new Intl.Locale(locale).maximize();
  return script !== undefined && RIGHT_TO_LEFT_SCRIPTS.has(script) ? 'rtl' : 'ltr';
}

/** The name of a locale's language, in `inLocale` (by default in the language itself). */
export function languageName(locale: string, inLocale: string = locale): string {
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- with the default `fallback: 'code'`, of() returns the code itself for a language it cannot name; only `fallback: 'none'` returns undefined
  return new Intl.DisplayNames([inLocale], { type: 'language' }).of(locale)!;
}
