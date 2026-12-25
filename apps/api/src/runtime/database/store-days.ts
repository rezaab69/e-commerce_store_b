// Periods of whole days in a store's time zone (NFR-I18N-03), as conditions on an instant. PostgreSQL
// knows every zone's changes of the clock, so a day of 23 or 25 hours is counted whole.
import { type AnyColumn, type SQL, sql } from 'drizzle-orm';

/** The first and the last day, both included, as `2026-12-31`. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/** How many days the range has; none when it ends before it starts. */
export function daysIn({ from, to }: DayRange): number {
  return Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY_MS + 1);
}

export function withinDays(column: AnyColumn | SQL, { from, to }: DayRange, timeZone: string): SQL {
  return sql`${column} >= (${from}::date)::timestamp at time zone ${timeZone}
    and ${column} < (${to}::date + 1)::timestamp at time zone ${timeZone}`;
}
