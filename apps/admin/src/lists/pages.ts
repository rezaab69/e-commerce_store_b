// Lists of the admin (UX §5 "List page"): the page is in the URL with the filters, so that a view
// can be bookmarked and shared. Cursor pages go forward with the API's cursor and back through
// the cursors already seen, which the URL keeps.

import { CURSOR_MAX_LENGTH } from '@sb/contracts';
import { z } from 'zod';

/** The page's fields of a list's search parameters; a malformed one is dropped, not an error. */
export const cursorSearchFields = {
  cursor: z.string().min(1).max(CURSOR_MAX_LENGTH).optional().catch(undefined),
  previous: z.array(z.string().max(CURSOR_MAX_LENGTH)).max(100).optional().catch(undefined),
};

export interface CursorSearch {
  readonly cursor?: string | undefined;
  /** The cursors of the pages before, the first page as `''`. */
  readonly previous?: readonly string[] | undefined;
}

/** The next page: its cursor, with the current page remembered for the way back. */
export function nextPage<S extends object>(
  search: S & CursorSearch,
  cursor: string,
): S & CursorSearch {
  return { ...search, cursor, previous: [...(search.previous ?? []), search.cursor ?? ''] };
}

/** The page before; the first page has neither cursor nor history. */
export function previousPage<S extends object>(search: S & CursorSearch): S & CursorSearch {
  const previous = [...(search.previous ?? [])];
  const back = previous.pop();
  return {
    ...firstPage(search),
    ...(back === undefined || back === '' ? {} : { cursor: back }),
    ...(previous.length === 0 ? {} : { previous }),
  };
}

/** The first page, as after a change of the filters or the sort. */
export function firstPage<S extends object>(search: S & CursorSearch): S & CursorSearch {
  // Verified boundary: only the page's fields, which are optional, are taken out.
  return Object.fromEntries(
    Object.entries(search).filter(([key]) => key !== 'cursor' && key !== 'previous'),
  ) as S & CursorSearch;
}

export interface BulkOutcome<T> {
  readonly succeeded: readonly T[];
  readonly failed: readonly { readonly item: T; readonly error: unknown }[];
}

/**
 * Runs `action` on every item, `concurrency` at a time, and reports which failed. Bulk actions
 * send one request per product until background bulk jobs arrive (P2-WP7); a few at a time stay
 * well inside the Admin API's rate limit.
 */
export async function runBulk<T>(
  items: readonly T[],
  action: (item: T) => Promise<unknown>,
  options: {
    readonly concurrency?: number;
    readonly onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<BulkOutcome<T>> {
  const results: ({ ok: true } | { ok: false; error: unknown })[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        await action(items[index] as T);
        results[index] = { ok: true };
      } catch (error) {
        results[index] = { ok: false, error };
      }
      done += 1;
      options.onProgress?.(done, items.length);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency ?? 4, items.length) }, worker),
  );
  return {
    succeeded: items.filter((_, index) => results[index]?.ok === true),
    failed: items.flatMap((item, index) => {
      const result = results[index];
      return result === undefined || result.ok ? [] : [{ item, error: result.error }];
    }),
  };
}
