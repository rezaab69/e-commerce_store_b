// The periods of the dashboard (ANL-001): whole days, and the days just before them to compare with.
const DAY_MS = 24 * 60 * 60 * 1_000;

export interface Period {
  readonly from: string;
  readonly to: string;
}

/** The day `days` after `day`; both as `2026-12-31`. */
export function dayAfter(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Every day of the period, in order. */
export function daysOf({ from, to }: Period): readonly string[] {
  const count = Math.max(0, (Date.parse(to) - Date.parse(from)) / DAY_MS + 1);
  return Array.from({ length: count }, (_, index) => dayAfter(from, index));
}

/** The period of the same length that ends the day before this one starts. */
export function previousPeriod(period: Period): Period {
  const { length } = daysOf(period);
  return { from: dayAfter(period.from, -length), to: dayAfter(period.from, -1) };
}

/** `part` of `whole` in ten thousandths, rounded down and at most all; `null` of nothing. */
export function shareBps(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.min(10_000, Math.floor((part * 10_000) / whole));
}
