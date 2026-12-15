// Handles (CAT-001, CNT-001): a resource's address in the storefront, such as a product's or a
// menu's. A handle is made from the title when the merchant gives none, in the title's own script,
// and takes a number when another resource of its kind has it (`shirt`, `shirt-2`). The contracts'
// HANDLE_PATTERN is the rule; what is built here always matches it.

export interface HandleRules {
  /** The longest handle, in characters (code points). */
  readonly maxLength: number;
  /** The handle of a title with nothing a handle can hold, such as `product`. */
  readonly fallback: string;
}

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

/** A handle for `title`: its words, lowercase, joined by hyphens; the fallback when it has none. */
export function handleFromTitle(title: string, rules: HandleRules): string {
  const words = title
    .normalize('NFC')
    .toLowerCase()
    .split(NOT_A_WORD_CHARACTER)
    .filter((word) => word !== '');
  // A word may start with a mark; the pattern allows it, so nothing more is needed.
  const handle = cut(words.join('-'), rules.maxLength);
  return handle === '' ? rules.fallback : handle;
}

/** `base` with `-number`, shortened so that the whole stays within the length limit. */
export function handleWithNumber(base: string, number: number, rules: HandleRules): string {
  const suffix = `-${String(number)}`;
  const kept = cut(base, rules.maxLength - suffix.length);
  return `${kept === '' ? rules.fallback : kept}${suffix}`;
}

/**
 * `base`, or the first `base-2`, `base-3`… that is not `taken`. Handles compare case aside, as
 * the database does.
 */
export function nextFreeHandle(base: string, taken: readonly string[], rules: HandleRules): string {
  const used = new Set(taken.map((handle) => handle.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let number = 2; ; number += 1) {
    const candidate = handleWithNumber(base, number, rules);
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
