// Amounts as merchants type them (P2.6.2): a decimal in their locale's way, read into the integer
// minor units the API takes, and written back the same way. Only digits move between the two, as
// in `money()`: no floating-point arithmetic touches an amount.
import { type CurrencyCode, currencyExponent } from '@sb/core';

import { toDecimalString } from './format.ts';

/** The largest amount the API takes, in minor units (`AMOUNT_MAX` of the contracts). */
const AMOUNT_MAX = 999_999_999_999;

interface NumberSymbols {
  readonly decimal: string;
  readonly group: string;
  /** The locale's digits 0 to 9, in order. */
  readonly digits: readonly string[];
}

const symbolsByLocale = new Map<string, NumberSymbols>();

function symbolsOf(locale: string): NumberSymbols {
  let symbols = symbolsByLocale.get(locale);
  if (symbols === undefined) {
    const format = new Intl.NumberFormat(locale, { useGrouping: true, minimumFractionDigits: 1 });
    const parts = format.formatToParts(12_345.6);
    const plain = new Intl.NumberFormat(locale, { useGrouping: false });
    symbols = {
      decimal: parts.find(({ type }) => type === 'decimal')?.value ?? '.',
      group: parts.find(({ type }) => type === 'group')?.value ?? ',',
      digits: Array.from({ length: 10 }, (_, digit) => plain.format(digit)),
    };
    symbolsByLocale.set(locale, symbols);
  }
  return symbols;
}

/** Spaces of any width: a locale that groups with one accepts any of them. */
const SPACE = /^[\s\u00a0\u202f]$/u;

/**
 * The decimal `text` typed in `locale`'s way, as a plain decimal string (`"1234.5"`), with at most
 * `fractionDigits` decimals; `null` for anything else: a sign, an exponent, misplaced grouping.
 */
export function parseDecimalInput(
  text: string,
  locale: string,
  fractionDigits: number,
): `${number}` | null {
  const { decimal, group, digits } = symbolsOf(locale);
  const groupsWithSpace = SPACE.test(group);
  let normalized = '';
  for (const character of text.trim()) {
    const digit = digits.indexOf(character);
    if (digit >= 0) normalized += String(digit);
    else if (character === decimal || (character === '.' && decimal !== '.' && group !== '.')) {
      normalized += '.';
    } else if (character === group || (groupsWithSpace && SPACE.test(character))) {
      normalized += ',';
    } else if (/^[0-9]$/u.test(character)) normalized += character;
    else return null;
  }
  const match = /^(?<whole>\d{1,3}(?:,\d{3})*|\d*)(?:\.(?<fraction>\d*))?$/u.exec(normalized);
  if (match?.groups === undefined) return null;
  const whole = (match.groups.whole ?? '').replaceAll(',', '');
  const fraction = match.groups.fraction ?? '';
  if ((whole === '' && fraction === '') || fraction.length > fractionDigits) return null;
  // Verified boundary: digits, then at most one point and digits.
  return `${whole === '' ? '0' : whole}${fraction === '' ? '' : `.${fraction}`}` as `${number}`;
}

/**
 * The minor units of `text`, typed in `locale`'s way for `currency`: `"1,234.56"` in `en` and
 * `"1.234,56"` in `de` are both 123456 for a currency of two decimals. `null` for anything else:
 * a sign, more decimals than the currency has, misplaced grouping, or more than the API takes.
 */
export function parseAmountInput(
  text: string,
  currency: CurrencyCode,
  locale: string,
): number | null {
  const exponent = currencyExponent(currency);
  const decimal = parseDecimalInput(text, locale, exponent);
  if (decimal === null) return null;
  const [whole = '', fraction = ''] = decimal.split('.');
  const minor = `${whole}${fraction.padEnd(exponent, '0')}`.replace(/^0+(?=\d)/u, '');
  // `AMOUNT_MAX` is the largest number of its length, so the length alone sets the limit.
  return minor.length > String(AMOUNT_MAX).length ? null : Number(minor);
}

/** A plain decimal string (`"1.25"`) as a field shows it: the locale's digits and decimal. */
export function decimalInputOf(decimal: `${number}`, locale: string, fractionDigits = 3): string {
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: fractionDigits,
  }).format(decimal);
}

/** `amount` minor units as a field shows them: the locale's digits and decimal, no grouping. */
export function amountInputOf(amount: number, currency: CurrencyCode, locale: string): string {
  const exponent = currencyExponent(currency);
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(toDecimalString(amount, exponent));
}
