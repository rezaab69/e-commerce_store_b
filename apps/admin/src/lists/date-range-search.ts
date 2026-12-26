// The period of a page's figures as its address has it (ANL-001, DSC-006). Apart from the control, so
// that a route can know it without loading the control (NFR-PERF-05).
import { z } from 'zod';

/** The last days that are offered, today included. */
export const LAST_DAYS = ['7', '30', '90', '365'] as const;
export const DEFAULT_DAYS = '30';

export const Day = z.iso.date();

/** The period in a page's address; the last 30 days when it says nothing. */
export const dateRangeSearchFields = {
  days: z.enum(LAST_DAYS).optional().catch(undefined),
  from: Day.optional().catch(undefined),
  to: Day.optional().catch(undefined),
};

export interface DateRangeSearch {
  readonly days?: (typeof LAST_DAYS)[number] | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export interface DateRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Days are counted on the calendar, so the clock's changes move nothing. */
export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/** The days the address asks for, given the store's day today. */
export function rangeOfSearch({ days, from, to }: DateRangeSearch, today: string): DateRange {
  if (from !== undefined && to !== undefined) return { from, to };
  return { from: addDays(today, 1 - Number(days ?? DEFAULT_DAYS)), to: today };
}
