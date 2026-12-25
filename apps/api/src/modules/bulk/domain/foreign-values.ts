// How other platforms write values in their exports (DAT-001; P6-WP10), turned into the way this
// platform's own CSV writes them: amounts with the separators of their site, digits of other
// scripts, weights in other units, lists parted by commas, plain text where HTML belongs. Amounts
// move digit by digit, as in `csv-values.ts`: nothing here calculates with money.
import { escapeCell, unescapeCell } from './csv-values.ts';

/** `text` with Persian and Arabic digits and separators as the Latin ones. */
export function latinDigits(text: string): string {
  return text
    .replaceAll(/[۰-۹]/gu, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replaceAll(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replaceAll('٫', '.')
    .replaceAll('٬', ',');
}

/** Which of the separators marks the decimals; `null` when the text has whole units only. */
function decimalSeparator(text: string): '.' | ',' | null {
  const [point, comma] = [text.lastIndexOf('.'), text.lastIndexOf(',')];
  if (point !== -1 && comma !== -1) return point > comma ? '.' : ',';
  // A point alone is a decimal one; a comma before exactly three digits groups thousands.
  if (point !== -1) return text.indexOf('.') === point ? '.' : null;
  if (comma === -1 || text.indexOf(',') !== comma) return null;
  return text.length - comma - 1 === 3 ? null : ',';
}

/**
 * An amount as this platform's CSV writes it: `1.234,50` and `1,234.5` are `1234.5`. Zeros after
 * the last decimal that says something are dropped, so that `50.00` is an amount in a currency
 * without decimals. With `toman`, the same sum in rials: ten times as many. What is no amount comes
 * back as it is, for the import to refuse.
 */
export function decimalText(raw: string, unit: 'currency' | 'toman' = 'currency'): string {
  const text = latinDigits(raw).replaceAll(/[\s\u00a0]/gu, '');
  if (!/^\d*(?:[.,]\d+)*$/u.test(text) || text === '') return raw.trim();
  const separator = decimalSeparator(text);
  const at = separator === null ? text.length : text.lastIndexOf(separator);
  const digits = (part: string): string => part.replaceAll(/[.,]/gu, '');
  let whole = digits(text.slice(0, at));
  let fraction = digits(text.slice(at + 1));
  if (unit === 'toman') {
    whole = `${whole}${fraction.slice(0, 1) || '0'}`;
    fraction = fraction.slice(1);
  }
  whole = whole.replace(/^0+(?=\d)/u, '') || '0';
  fraction = fraction.replace(/0+$/u, '');
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/** A whole quantity on hand: what a shop owes its customers (below zero) is none on hand. */
export function quantityOf(raw: string): number | null {
  const value = Number(latinDigits(raw).trim());
  return raw.trim() === '' || !Number.isFinite(value) ? null : Math.max(0, Math.floor(value));
}

export const GRAMS = Object.freeze({
  weightGrams: 1,
  weightKg: 1_000,
  weightLb: 453.592_37,
  weightOz: 28.349_523_125,
});

/** A weight in grams, rounded; what is no number comes back as it is, for the import to refuse. */
export function gramsText(raw: string, unit: keyof typeof GRAMS): string {
  const text = latinDigits(raw).trim().replace(',', '.');
  const value = Number(text);
  return text === '' || !Number.isFinite(value) ? text : String(Math.round(value * GRAMS[unit]));
}

/** The parts of a comma-separated list, in which `\,` is a comma of a part. */
export function commaList(text: string): string[] {
  return text
    .split(/(?<!\\),/u)
    .map((part) => part.replaceAll('\\,', ',').trim())
    .filter((part) => part !== '');
}

/** Each text once, case aside, as it was first written. */
export function unique(texts: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const text of texts) {
    if (!seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text);
  }
  return [...seen.values()];
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#039;': "'",
  '&#8211;': '–',
};

/** Names some platforms keep as HTML. */
export function plainName(text: string): string {
  return text.replaceAll(/&(?:amp|lt|gt|quot|#039|#8211);/gu, (entity) => ENTITIES[entity] ?? '');
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const BLOCK = /<(?:p|div|ul|ol|table|h[1-6]|blockquote|figure|section)\b/iu;

/** Text whose line breaks mean paragraphs, as WordPress shows it; HTML with blocks stays as it is. */
export function paragraphs(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '' || BLOCK.test(trimmed)) return trimmed;
  return trimmed
    .split(/\n\s*\n/u)
    .map((part) => `<p>${part.trim().replaceAll(/\s*\n\s*/gu, '<br>')}</p>`)
    .join('');
}

/** An address of an image as one word, which `Image URLs` needs. */
export function imageAddress(text: string): string {
  return text.trim().replaceAll(/\s/gu, '%20');
}

/** A cell another platform wrote: its guard against formulas, or before a long number, taken off. */
export function foreignCell(raw: string): string {
  const text = unescapeCell(raw.trim()).trim();
  return /^'[\d۰-۹+]/u.test(text) ? text.slice(1) : text;
}

/** A cell of this platform's own CSV that reads back as `text`. */
export const ownCell = escapeCell;
