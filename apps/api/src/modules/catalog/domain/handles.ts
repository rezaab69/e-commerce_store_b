// Product handles (CAT-001): the product's address in the storefront. A handle is made from the
// title when the merchant gives none, in the title's own script, and takes a number when another
// product of the store has it (`shirt`, `shirt-2`). The contracts' HANDLE_PATTERN is the rule;
// what is built here always matches it.

/** The longest handle, in characters (`PRODUCT_HANDLE_MAX_LENGTH` of the contracts). */
const HANDLE_MAX_LENGTH = 255;

/** The handle of a title with nothing a handle can hold. */
const FALLBACK = 'product';

/** What a handle's words consist of: lowercase letters, marks and digits of any script. */
const NOT_A_WORD_CHARACTER = /[^\p{Ll}\p{Lm}\p{Lo}\p{Mn}\p{Mc}\p{Nd}]+/gu;

/** The first `length` characters (code points) of `text`, without a hyphen at the end. */
function cut(text: string, length: number): string {
  const characters = Array.from(text);
  if (characters.length <= length) return text;
  let end = length;
  while (end > 0 && characters[end - 1] === '-') end -= 1;
  return characters.slice(0, end).join('');
}

/** A handle for `title`: its words, lowercase, joined by hyphens; `product` when it has none. */
export function handleFromTitle(title: string): string {
  const words = title
    .normalize('NFC')
    .toLowerCase()
    .split(NOT_A_WORD_CHARACTER)
    .filter((word) => word !== '');
  // A word may start with a mark; the pattern allows it, so nothing more is needed.
  const handle = cut(words.join('-'), HANDLE_MAX_LENGTH);
  return handle === '' ? FALLBACK : handle;
}

/** `base` with `-number`, shortened so that the whole stays within the length limit. */
export function handleWithNumber(base: string, number: number): string {
  const suffix = `-${String(number)}`;
  const kept = cut(base, HANDLE_MAX_LENGTH - suffix.length);
  return `${kept === '' ? FALLBACK : kept}${suffix}`;
}

/**
 * `base`, or the first `base-2`, `base-3`… that is not `taken`. Handles compare case aside, as
 * the database does (citext).
 */
export function nextFreeHandle(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((handle) => handle.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let number = 2; ; number += 1) {
    const candidate = handleWithNumber(base, number);
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
