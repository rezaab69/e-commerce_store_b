// Product and collection handles (CAT-001): the rules of `@sb/core`'s handles, at the catalog's
// length and with its fallback. The contracts' HANDLE_PATTERN is the rule; what is built here
// always matches it.
import {
  handleFromTitle as coreHandleFromTitle,
  handleWithNumber as coreHandleWithNumber,
  nextFreeHandle as coreNextFreeHandle,
} from '@sb/core';

/** The longest handle (`PRODUCT_HANDLE_MAX_LENGTH` of the contracts) and a title's fallback. */
const RULES = { maxLength: 255, fallback: 'product' };

/** A handle for `title`: its words, lowercase, joined by hyphens; `product` when it has none. */
export function handleFromTitle(title: string): string {
  return coreHandleFromTitle(title, RULES);
}

/** `base` with `-number`, shortened so that the whole stays within the length limit. */
export function handleWithNumber(base: string, number: number): string {
  return coreHandleWithNumber(base, number, RULES);
}

/** `base`, or the first `base-2`, `base-3`… that is not `taken`, case aside. */
export function nextFreeHandle(base: string, taken: readonly string[]): string {
  return coreNextFreeHandle(base, taken, RULES);
}
