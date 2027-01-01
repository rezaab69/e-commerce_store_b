// The shared formatters (engineering standards §7.3): money, numbers and dates are displayed
// only through these, never by building strings.
import { currencyExponent, type CurrencyCode, type Money } from '@sb/core';

export type DateStyle = 'short' | 'medium' | 'long' | 'full';

/** Number options without the currency styles: money goes through `money()`. */
export type NumberOptions = Omit<
  Intl.NumberFormatOptions,
  'style' | 'currency' | 'currencyDisplay' | 'currencySign'
> & { readonly style?: 'decimal' | 'percent' | 'unit' };

export interface FormatterOptions {
  /** A BCP 47 locale: the store's language on storefront pages, the admin's language there. */
  readonly locale: string;
  /** An IANA time zone, normally the store's (NFR-I18N-03). */
  readonly timeZone: string;
  /**
   * How amounts are written: `locale` as the language does for shoppers (`$1,234.50`); `unit-last` as
   * the admin does, the same for every currency: the number, then its unit (`2,850,000 IRR`), without
   * the fraction of a whole amount.
   */
  readonly amounts?: 'locale' | 'unit-last';
}

/** Currencies whose fraction exists on paper only: nobody prices, pays or reads a part of a rial. */
const WITHOUT_FRACTION: ReadonlySet<string> = new Set(['IRR']);

export interface Formatters {
  readonly locale: string;
  readonly timeZone: string;
  /** An amount of money, exactly: from its integer minor units, never through a float. */
  money(value: Money): string;
  /** The same for a price list: without the fraction of a whole amount, `$49` for `$49.00`. */
  price(value: Money): string;
  /** An amount shortened for the axis of a chart: `1.5M`, and its unit is said elsewhere. */
  shortMoney(value: Money): string;
  number(value: number, options?: NumberOptions): string;
  /** The calendar date of an instant in the time zone. */
  date(value: Date, style?: DateStyle): string;
  /** The date and the time of an instant in the time zone. */
  dateTime(value: Date, style?: DateStyle): string;
}

/**
 * Formatters for one locale and time zone. They cache their `Intl` formats, so create them once
 * per locale and time zone, not once per value.
 *
 * @throws {RangeError} when the locale or the time zone is invalid.
 */
export function createFormatters({
  locale,
  timeZone,
  amounts = 'locale',
}: FormatterOptions): Formatters {
  // Fail on a bad locale or time zone now rather than at the first date displayed.
  new Intl.DateTimeFormat(locale, { timeZone });

  const currencyFormats = new Map<string, Intl.NumberFormat>();
  const dateFormats = new Map<string, Intl.DateTimeFormat>();

  function currencyFormat(
    currency: CurrencyCode,
    trailingZeroDisplay: 'auto' | 'stripIfInteger',
  ): Intl.NumberFormat {
    const key = `${currency} ${trailingZeroDisplay}`;
    let format = currencyFormats.get(key);
    if (format === undefined) {
      const exponent = currencyExponent(currency);
      format = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        minimumFractionDigits: exponent,
        maximumFractionDigits: exponent,
        trailingZeroDisplay,
      });
      currencyFormats.set(key, format);
    }
    return format;
  }

  function dateFormat(dateStyle: DateStyle, withTime: boolean): Intl.DateTimeFormat {
    const key = `${dateStyle}:${String(withTime)}`;
    let format = dateFormats.get(key);
    if (format === undefined) {
      format = new Intl.DateTimeFormat(locale, {
        timeZone,
        dateStyle,
        ...(withTime ? { timeStyle: 'short' } : {}),
      });
      dateFormats.set(key, format);
    }
    return format;
  }

  const written = ({ amount, currency }: Money, zeros: 'auto' | 'stripIfInteger'): string =>
    currencyFormat(currency, zeros).format(toDecimalString(amount, currencyExponent(currency)));

  const unitLast = ({ amount, currency }: Money): string => {
    const exponent = currencyExponent(currency);
    const fraction = WITHOUT_FRACTION.has(currency) ? 0 : exponent;
    const number = new Intl.NumberFormat(locale, {
      minimumFractionDigits: fraction,
      maximumFractionDigits: fraction,
      trailingZeroDisplay: 'stripIfInteger',
      // An amount that rounds to nothing is nothing, not "-0".
      signDisplay: 'negative',
    }).format(toDecimalString(amount, exponent));
    return `${number}\u00a0${currencyUnitOf(currency, locale)}`;
  };
  const isUnitLast = amounts === 'unit-last';

  return Object.freeze({
    locale,
    timeZone,
    money: (value: Money) => (isUnitLast ? unitLast(value) : written(value, 'auto')),
    price: (value: Money) => (isUnitLast ? unitLast(value) : written(value, 'stripIfInteger')),
    shortMoney: ({ amount, currency }: Money) =>
      new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
        toDecimalString(amount, currencyExponent(currency)),
      ),
    number: (value: number, options?: NumberOptions) =>
      new Intl.NumberFormat(locale, options).format(value),
    date: (value: Date, style: DateStyle = 'medium') => dateFormat(style, false).format(value),
    dateTime: (value: Date, style: DateStyle = 'medium') => dateFormat(style, true).format(value),
  });
}

/**
 * What stands after an amount: the currency's code, or in Persian the word or sign people use for it,
 * such as `ریال`.
 */
export function currencyUnitOf(currency: CurrencyCode, locale: string): string {
  if (new Intl.Locale(locale).language !== 'fa') return currency;
  const sign = new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .find(({ type }) => type === 'currency');
  return sign?.value ?? currency;
}

/**
 * `12345` minor units with exponent 2 as the decimal string `"123.45"`. `Intl.NumberFormat`
 * formats such a string exactly, which a float such as `123.45` does not guarantee for large
 * amounts. Only digits move, so no arithmetic is done on the amount.
 */
export function toDecimalString(amount: number, exponent: number): `${number}` {
  const sign = amount < 0 ? '-' : '';
  const digits = String(amount)
    .replace('-', '')
    .padStart(exponent + 1, '0');
  const split = digits.length - exponent;
  const decimal = exponent === 0 ? digits : `${digits.slice(0, split)}.${digits.slice(split)}`;
  // Verified boundary: an optional minus sign, digits and at most one decimal point.
  return `${sign}${decimal}` as `${number}`;
}
