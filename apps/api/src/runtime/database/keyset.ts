// Keyset pagination in SQL (API design §6.1; data model §2: list screens index
// `(store_id, <filter>, <sort> desc, id)`): the rows after a position, in the order of the sort.
// The columns compare as one row, so the sort ends with a unique column (the identifier) and
// every column sorts in the same direction. Sort columns must be non-null and hold values a
// cursor carries exactly: timestamps from the injected clock (milliseconds), text, integers.
import { type AnyColumn, asc, desc, type SQL, sql } from 'drizzle-orm';

export type SortDirection = 'asc' | 'desc';

/** `(a, b, id) > ($1, $2, $3)` (ascending) or `<` (descending); nothing on the first page. */
export function keysetAfter(
  columns: readonly AnyColumn[],
  direction: SortDirection,
  after: readonly unknown[] | null,
): SQL | undefined {
  if (after === null) return undefined;
  const operator = direction === 'asc' ? sql`>` : sql`<`;
  return sql`(${sql.join([...columns], sql`, `)}) ${operator} (${sql.join(
    after.map((value) => sql`${value}`),
    sql`, `,
  )})`;
}

/** The `order by` of the sort: every column in its direction. */
export function keysetOrder(columns: readonly AnyColumn[], direction: SortDirection): SQL[] {
  return columns.map((column) => (direction === 'asc' ? asc(column) : desc(column)));
}
