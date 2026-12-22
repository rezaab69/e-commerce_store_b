// The countries of the world as options, named through `Intl` in any language: the admin's store
// forms and a shopper's address forms offer the same ones.

export interface CountryOption {
  /** ISO 3166-1 alpha-2. */
  readonly value: string;
  readonly label: string;
}

/**
 * Region codes that are not countries: groupings, private-use codes, and those CLDR has for parts of
 * a country, such as IC for the Canary Islands, which no address uses.
 */
const NOT_COUNTRIES: ReadonlySet<string> = new Set(
  'EU EZ UN QO XA XB ZZ CP CQ DG EA IC'.split(' '),
);

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Whether `code` is not a retired code, such as DD for Germany: it would name a country twice. */
function isCurrentCode(code: string): boolean {
  try {
    return new Intl.Locale(`und-${code}`).region === code;
  } catch {
    return false;
  }
}

/** Every country, named in `locale` and sorted by name. */
export function countryOptions(locale: string): readonly CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
  const options: CountryOption[] = [];
  for (const first of LETTERS) {
    for (const second of LETTERS) {
      const code = `${first}${second}`;
      if (NOT_COUNTRIES.has(code) || !isCurrentCode(code)) continue;
      const label = names.of(code);
      if (label !== undefined) options.push({ value: code, label });
    }
  }
  return options.toSorted((a, b) => a.label.localeCompare(b.label, locale));
}
