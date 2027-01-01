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
const isSpace = (character: string): boolean => character !== '' && character.trim() === '';

/** Arabic-Indic and Persian digits: a keyboard may write them whatever the admin's language is. */
const EASTERN_DIGITS = ['٠١٢٣٤٥٦٧٨٩', '۰۱۲۳۴۵۶۷۸۹'];

/** The digit `character` stands for, in the locale's digits, in ASCII or in Eastern Arabic ones. */
function digitOf(character: string, { digits }: NumberSymbols): string | null {
  for (const written of [digits, '0123456789', ...EASTERN_DIGITS]) {
    const digit = written.indexOf(character);
    if (digit >= 0) return String(digit);
  }
  return null;
}

/** A separator as `.` or `,`, whichever it means in the locale; `null` for anything else. */
function separatorOf(character: string, { decimal, group }: NumberSymbols): '.' | ',' | null {
  if (character === decimal) return '.';
  if (character === group || (isSpace(group) && isSpace(character))) return ',';
  if (character === '.' && group !== '.') return '.';
  // Where the language has a comma of its own, the keyboard's comma groups as well.
  return (character === ',' || character === '،') && group === '٬' ? ',' : null;
}

/** `text` in ASCII digits with `.` and `,`; `null` when it has anything else. */
function normalized(text: string, symbols: NumberSymbols): string | null {
  let result = '';
  for (const character of text.trim()) {
    const plain = digitOf(character, symbols) ?? separatorOf(character, symbols);
    if (plain === null) return null;
    result += plain;
  }
  return result;
}

/** Digits, grouped by threes or not at all, and at most one decimal point. */
const DECIMAL = /^(?<whole>\d{1,3}(?:,\d{3})*|\d*)(?:\.(?<fraction>\d*))?$/u;

/**
 * The decimal `text` typed in `locale`'s way, as a plain decimal string (`"1234.5"`), with at most
 * `fractionDigits` decimals; `null` for anything else: a sign, an exponent, misplaced grouping.
 */
export function parseDecimalInput(
  text: string,
  locale: string,
  fractionDigits: number,
): `${number}` | null {
  const match = DECIMAL.exec(normalized(text, symbolsOf(locale)) ?? 'not a number');
  if (match?.groups === undefined) return null;
  const whole = (match.groups.whole ?? '').replaceAll(',', '');
  const fraction = match.groups.fraction ?? '';
  if ((whole === '' && fraction === '') || fraction.length > fractionDigits) return null;
  // Verified boundary: digits, then at most one point and digits.
  return `${whole === '' ? '0' : whole}${fraction === '' ? '' : `.${fraction}`}` as `${number}`;
}

export interface TypedAmount {
  readonly text: string;
  /** Where the cursor stands in `text`. */
  readonly cursor: number;
}

/**
 * What an amount field shows after an edit (`2850000` becomes `2,850,000`), with the cursor after the
 * same digit as before. `before` is what the field held. Text that is not a well-formed amount stays
 * as it was typed, so that `12,5` is refused as it stands and never turns into 125.
 */
export function groupAmountInput(before: string, typed: TypedAmount, locale: string): TypedAmount {
  const symbols = symbolsOf(locale);
  const after = normalized(typed.text, symbols);
  if (after === null || after === '') return typed;
  const wasWellFormed =
    before === '' || parseDecimalInput(before, locale, Number.POSITIVE_INFINITY) !== null;
  // With a separator that came from the keyboard or a paste, the separators are the merchant's own.
  const isSeparator = (character: string) => separatorOf(character, symbols) === ',';
  const separators = (text: string) => Array.from(text.trim()).filter(isSeparator).length;
  const addedSeparator = separators(typed.text) > separators(before);
  if (!DECIMAL.test(after) && (!wasWellFormed || addedSeparator)) return typed;
  const [whole = '', fraction, extra] = after.replaceAll(',', '').split('.');
  if (extra !== undefined) return typed;

  const significant = whole.replace(/^0+(?=\d)/u, '');
  const grouped = significant.replaceAll(/\B(?=(?:\d{3})+$)/gu, ',');
  const plain = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  // Digits and the point keep their place; separators come and go.
  const kept = Array.from(typed.text.slice(0, typed.cursor).trimStart()).filter(
    (character) => !isSeparator(character),
  ).length;
  let left = kept - (whole.length - significant.length);
  let cursor = 0;
  while (left > 0 && cursor < plain.length) {
    if (plain[cursor] !== ',') left -= 1;
    cursor += 1;
  }
  const text = Array.from(plain, (character) =>
    character === ','
      ? symbols.group
      : character === '.'
        ? symbols.decimal
        : (symbols.digits[Number(character)] ?? character),
  ).join('');
  return { text, cursor };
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

/**
 * The same as the admin's amount fields show it: grouped, and the decimals only when there are any
 * (`2,850,000`, `24.50`). Addresses and the fields of a store keep `amountInputOf()`.
 */
export function groupedAmountInputOf(
  amount: number,
  currency: CurrencyCode,
  locale: string,
): string {
  const exponent = currencyExponent(currency);
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(toDecimalString(amount, exponent));
}
