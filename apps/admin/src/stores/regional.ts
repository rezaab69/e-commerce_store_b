// The currencies, time zones and languages a store can be created with (TEN-002),
// named in the admin's language through `Intl`, and the defaults the browser suggests. The API
// checks the same values (store profile rules).

export interface RegionalOption {
  readonly value: string;
  readonly label: string;
}

/** Languages a storefront can start in; more join with the language packs (P7.9.4). */
const STORE_LANGUAGES = [
  'ar',
  'de',
  'en',
  'es',
  'fa',
  'fr',
  'he',
  'it',
  'ja',
  'ko',
  'nl',
  'pl',
  'pt',
  'ru',
  'sv',
  'tr',
  'zh',
] as const;

const EURO_COUNTRIES = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'AD',
  'MC',
  'SM',
  'VA',
  'ME',
  'XK',
]);

/** The currency of a country, for the countries where it is not the euro or obvious. */
const COUNTRY_CURRENCIES: Readonly<Record<string, string>> = {
  AE: 'AED',
  AR: 'ARS',
  AU: 'AUD',
  BR: 'BRL',
  CA: 'CAD',
  CH: 'CHF',
  CL: 'CLP',
  CN: 'CNY',
  CO: 'COP',
  CZ: 'CZK',
  DK: 'DKK',
  EG: 'EGP',
  GB: 'GBP',
  HK: 'HKD',
  HU: 'HUF',
  ID: 'IDR',
  IL: 'ILS',
  IN: 'INR',
  IR: 'IRR',
  IS: 'ISK',
  JP: 'JPY',
  KR: 'KRW',
  MA: 'MAD',
  MX: 'MXN',
  MY: 'MYR',
  NG: 'NGN',
  NO: 'NOK',
  NZ: 'NZD',
  PH: 'PHP',
  PK: 'PKR',
  PL: 'PLN',
  QA: 'QAR',
  RO: 'RON',
  RS: 'RSD',
  SA: 'SAR',
  SE: 'SEK',
  SG: 'SGD',
  TH: 'THB',
  TR: 'TRY',
  TW: 'TWD',
  UA: 'UAH',
  US: 'USD',
  VN: 'VND',
  ZA: 'ZAR',
};

function byLabel(a: RegionalOption, b: RegionalOption): number {
  return a.label.localeCompare(b.label);
}

/** Every currency `Intl` knows, named in `locale` with its code: "Euro (EUR)". */
export function currencyOptions(locale: string): readonly RegionalOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'currency', fallback: 'none' });
  return Intl.supportedValuesOf('currency')
    .map((code) => {
      const name = names.of(code);
      return { value: code, label: name === undefined ? code : `${name} (${code})` };
    })
    .toSorted(byLabel);
}

/** Every IANA time zone, by its identifier, which names the place: "Europe/Berlin". */
export function timeZoneOptions(): readonly RegionalOption[] {
  return Intl.supportedValuesOf('timeZone').map((zone) => ({
    value: zone,
    label: zone.replaceAll('_', ' '),
  }));
}

/** The languages a store can start in, named in `locale`. */
export function languageOptions(locale: string): readonly RegionalOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'language', fallback: 'code' });
  return STORE_LANGUAGES.map((code) => ({ value: code, label: names.of(code) ?? code })).toSorted(
    byLabel,
  );
}

export function currencyOf(country: string): string | undefined {
  return EURO_COUNTRIES.has(country) ? 'EUR' : COUNTRY_CURRENCIES[country];
}

export interface RegionalDefaults {
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
}

/**
 * What the browser suggests: the country of its language ("de-AT" → Austria), that country's
 * currency, the browser's time zone and the language itself, when stores support it.
 */
export function regionalDefaults(
  browserLanguage: string,
  browserTimeZone: string,
): RegionalDefaults {
  let country = '';
  let language = 'en';
  try {
    const locale = new Intl.Locale(browserLanguage).maximize();
    country = locale.region ?? '';
    language = locale.language;
  } catch {
    // An invalid tag suggests nothing.
  }
  return {
    countryCode: country,
    currencyCode: currencyOf(country) ?? '',
    timezone: Intl.supportedValuesOf('timeZone').includes(browserTimeZone) ? browserTimeZone : '',
    defaultLocale: STORE_LANGUAGES.some((code) => code === language) ? language : 'en',
  };
}

/**
 * A handle suggested by a store's name: lowercase ASCII letters and digits joined by single
 * hyphens, starting with a letter, at most 40 characters (the API's handle rules).
 */
export function suggestHandle(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}
