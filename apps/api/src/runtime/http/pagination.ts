// Cursor pagination (API design §6.1): keyset pagination over a sort that ends with the identifier,
// so that pages stay stable while rows are added or removed. A cursor carries the sort it belongs
// to and the last item's sort values; it is opaque to clients (base64url JSON), and a cursor of
// another list or sort, or one that was tampered with, is refused as invalid. A cursor only ever
// narrows a query that row-level security already confines to the caller's store.
import type { PageInfo } from '@sb/contracts';
import { type AppError, err, ok, type Result, validationError } from '@sb/core';
import { z } from 'zod';

/** A sort value a cursor can carry exactly: text, an integer, or an instant as ISO 8601. */
export type CursorValue = string | number;

const CursorBody = z.object({
  s: z.string(),
  // PostgreSQL stores no text with the NUL character, and fails on a query that compares with it.
  v: z.array(z.union([z.string().refine((text) => !text.includes('\0')), z.number()])),
});

/** The cursor after an item: the sort it belongs to, such as `createdAt:desc`, and its values. */
export function encodeCursor(sort: string, values: readonly CursorValue[]): string {
  return Buffer.from(JSON.stringify({ s: sort, v: values }), 'utf8').toString('base64url');
}

const INVALID_CURSOR = validationError([
  {
    path: 'cursor',
    code: 'invalid_cursor',
    message: 'This cursor does not belong to this list and sort. Start again from the first page.',
  },
]);

/**
 * The position a cursor names, checked against the values the list's sort has (`values`, such as
 * `z.tuple([z.iso.datetime(), z.uuid()])`); `null` without a cursor, the first page.
 */
export function decodeCursor<T>(
  cursor: string | undefined,
  sort: string,
  values: z.ZodType<T>,
): Result<T | null, AppError> {
  if (cursor === undefined) return ok(null);
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return err(INVALID_CURSOR);
  }
  const body = CursorBody.safeParse(raw);
  if (!body.success || body.data.s !== sort) return err(INVALID_CURSOR);
  const position = values.safeParse(body.data.v);
  return position.success ? ok(position.data) : err(INVALID_CURSOR);
}

/**
 * One page of a list, from the rows a query returned when asked for `limit + 1`: the extra row
 * only tells that there is more. The next cursor names the last item of the page.
 */
export function pageOf<T>(
  rows: readonly T[],
  limit: number,
  sort: string,
  positionOf: (item: T) => readonly CursorValue[],
): { readonly data: readonly T[]; readonly page: PageInfo } {
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  const hasMore = rows.length > limit && last !== undefined;
  return {
    data,
    page: { nextCursor: hasMore ? encodeCursor(sort, positionOf(last)) : null, hasMore },
  };
}
