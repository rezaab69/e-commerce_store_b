// What each day's visits add up to (P6.4.2; ADR-017), counted again every hour from the events: a day
// that is counted twice says the same. Days are the store's own, so the last few are counted, and
// a worker that was away for a day leaves no gap.
import type { Clock } from '@sb/core';

import { dayAfter } from '../domain/periods.ts';
import type { AnalyticsStore } from './ports.ts';

/** Today and the two days before. */
export const DAYS_COUNTED = 3;

/** The day it is in the time zone, as `2026-12-31`. */
export function dayIn(timeZone: string, now: Date): string {
  // Swedish writes dates as ISO 8601 does.
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(now);
}

export class CountVisits {
  readonly #deps: { readonly clock: Clock; readonly store: () => AnalyticsStore };

  constructor(deps: { readonly clock: Clock; readonly store: () => AnalyticsStore }) {
    this.#deps = deps;
  }

  /** The `index`-th day back from today, in the open unit of work of a store in the time zone. */
  async countDay(index: number, timeZone: string): Promise<void> {
    const now = this.#deps.clock.now();
    await this.#deps.store().countDay(dayAfter(dayIn(timeZone, now), -index), timeZone, now);
  }
}
