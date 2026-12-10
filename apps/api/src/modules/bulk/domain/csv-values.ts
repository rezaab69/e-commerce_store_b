// Values in a CSV file are written the same way in every locale, so that a file moves between
// people and tools unchanged (P2.7.2): amounts as decimals with a point and no grouping (`1234.5`),
// yes or no as `true` and `false` (`yes`, `no`, `1` and `0` are read too), whole numbers as
// digits. Amounts move between text and minor units digit by digit; no floating-point arithmetic.

const DIGITS = '0123456789';

function allDigits(text: string): boolean {
  if (text === '') return false;
  for (const character of text) if (!DIGITS.includes(character)) return false;
  return true;
}

/** The largest amount, in minor units (the contracts' `AMOUNT_MAX`). */
const AMOUNT_MAX = 999_999_999_999;

/**
 * `text` as minor units of a currency with `exponent` decimals: `"12.5"` is 1250 for 2. `null`
 * for anything else: a sign, grouping, more decimals than the currency has, or too large.
 */
export function amountOf(text: string, exponent: number): number | null {
  const [whole = '', fraction = '', ...rest] = text.trim().split('.');
  if (rest.length > 0 || fraction.length > exponent) return null;
  if (!(allDigits(whole) || (whole === '' && fraction !== ''))) return null;
  if (fraction !== '' && !allDigits(fraction)) return null;
  const minor = `${whole}${fraction.padEnd(exponent, '0')}`.replace(/^0+(?=\d)/u, '');
  // `AMOUNT_MAX` is the largest number of its length, so the length alone sets the limit.
  return minor.length > String(AMOUNT_MAX).length ? null : Number(minor);
}

/** `amount` minor units as the decimal `amountOf` reads: `1250` is `"12.50"` for 2 decimals. */
export function decimalOf(amount: number, exponent: number): string {
  const digits = String(amount).padStart(exponent + 1, '0');
  return exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

const TRUE = new Set(['true', 'yes', '1']);
const FALSE = new Set(['false', 'no', '0']);

/** `text` as yes or no, any case; `null` for anything else. */
export function booleanOf(text: string): boolean | null {
  const word = text.trim().toLowerCase();
  if (TRUE.has(word)) return true;
  if (FALSE.has(word)) return false;
  return null;
}

/** `text` as a whole number from 0 to `max`; `null` for anything else. */
export function wholeNumberOf(text: string, max: number): number | null {
  const digits = text.trim();
  if (!allDigits(digits) || digits.length > String(max).length) return null;
  const value = Number(digits);
  return value <= max ? value : null;
}

/** What spreadsheets read as a formula when a cell starts with it (security §6.5). */
const FORMULA_STARTS = ['=', '+', '-', '@', '\t', '\r'];

/** Whether the text, after any apostrophes it starts with, starts like a formula. */
function formulaLike(text: string): boolean {
  const rest = text.replace(/^'+/u, '');
  return FORMULA_STARTS.some((start) => rest.startsWith(start));
}

/**
 * A text cell as an export writes it: one that a spreadsheet would run as a formula gets a leading
 * apostrophe, which spreadsheets show as text. Text that already starts with apostrophes before
 * such a start gets one more, so that reading it back gives it exactly.
 */
export function escapeCell(text: string): string {
  return formulaLike(text) ? `'${text}` : text;
}

/** A cell as an import reads it: the apostrophe `escapeCell` added is taken back. */
export function unescapeCell(text: string): string {
  return text.startsWith("'") && formulaLike(text) ? text.slice(1) : text;
}
