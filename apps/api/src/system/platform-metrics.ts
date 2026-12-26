// The platform's own figures (P7.4.7; PLT-007), a row for each day, figure and currency in
// `platform.daily_metrics`, which the console reads. They count across stores, so the worker's
// system role makes them: every hour for today, and for yesterday, whose last hour the round
// before missed. A day is one of UTC. What happened on a day is counted again; what there is at a
// moment, the open stores and the recurring revenue, only for today, as nobody remembers how many there were.
import { Inject, Injectable } from '@nestjs/common';
import type { PlatformMetric } from '@sb/contracts';
import type { Clock } from '@sb/core';
import { platformDailyMetrics } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { type SQL, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';

import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { CLOCK, LOGGER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

export const platformMetricsJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.platform_metrics',
  payload: z.object({}),
  schedule: '7 * * * *',
});

const DAY_MS = 86_400_000;

/** `currency` is empty for a count. */
type Figure = Record<string, unknown> & { readonly currency: string; readonly value: string };

/** What happened from `from` until `to`. */
const events = (from: Date, to: Date): Partial<Record<PlatformMetric, SQL>> => {
  const within = (column: string): SQL =>
    sql`${sql.raw(column)} >= ${from.toISOString()}::timestamptz AND ${sql.raw(column)} < ${to.toISOString()}::timestamptz`;
  // Store by store, so that each uses its index on `(store_id, placed_at)`.
  const orders = sql`
    platform.stores s
    CROSS JOIN LATERAL (
      SELECT o.currency_code, count(*) AS placed, sum(o.total_amount) AS total
        FROM tenant.orders o
       WHERE o.store_id = s.id AND NOT o.is_test AND o.status <> 'cancelled'
         AND ${within('o.placed_at')}
       GROUP BY o.currency_code) d`;
  return {
    'accounts.created': sql`SELECT '' AS currency, count(*) AS value FROM platform.users WHERE ${within('created_at')}`,
    'stores.created': sql`SELECT '' AS currency, count(*) AS value FROM platform.stores WHERE provisioned_at IS NOT NULL AND ${within('created_at')}`,
    'stores.activated': sql`SELECT '' AS currency, count(*) AS value FROM platform.stores WHERE ${within('launched_at')}`,
    'stores.churned': sql`
      SELECT '' AS currency, count(*) AS value FROM platform.stores
       WHERE (status = 'closed' OR (status = 'suspended' AND suspended_by = 'billing'))
         AND ${within('status_changed_at')}`,
    'orders.placed': sql`SELECT '' AS currency, coalesce(sum(d.placed), 0) AS value FROM ${orders}`,
    'orders.value': sql`SELECT d.currency_code AS currency, sum(d.total) AS value FROM ${orders} GROUP BY d.currency_code`,
  };
};

/** What there is now. */
const STATE: Partial<Record<PlatformMetric, SQL>> = {
  'stores.active': sql`
    SELECT '' AS currency, count(*) AS value FROM platform.stores
     WHERE provisioned_at IS NOT NULL AND status IN ('trial', 'active', 'past_due')`,
  // By the month: a year's price in twelve parts, rounded down for each store.
  'revenue.recurring': sql`
    SELECT p.currency_code AS currency,
           sum(CASE s.billing_interval WHEN 'year' THEN p.price_annual_amount / 12
                                       ELSE p.price_monthly_amount END) AS value
      FROM platform.subscriptions s
      JOIN platform.plans p ON p.id = s.plan_id
     WHERE s.status IN ('active', 'past_due') AND s.current_period_end IS NOT NULL
     GROUP BY p.currency_code`,
};

@Injectable()
export class PlatformMetricsProcessor implements JobProcessor<typeof platformMetricsJob> {
  readonly job = platformMetricsJob;
  readonly #db: SystemDatabase;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#logger = logger;
  }

  async process(): Promise<{ readonly figures: number }> {
    const now = this.#clock.now();
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const shifted = (days: number) => new Date(today.getTime() + days * DAY_MS);
    const figures =
      (await this.#write(shifted(-1), events(shifted(-1), today), now)) +
      (await this.#write(today, { ...events(today, shifted(1)), ...STATE }, now));
    this.#logger.info(
      { event: 'platform_metrics.counted', figures },
      'The figures of the platform are up to date',
    );
    return { figures };
  }

  async #write(
    date: Date,
    queries: Partial<Record<PlatformMetric, SQL>>,
    updatedAt: Date,
  ): Promise<number> {
    const day = date.toISOString().slice(0, 10);
    let written = 0;
    for (const [metric, query] of Object.entries(queries)) {
      const { rows } = await this.#db.execute<Figure>(query);
      for (const { currency, value } of rows) {
        // PostgreSQL answers counts and sums as text; these fit a number (`mode: 'number'`).
        const figure = { value: Number(value), updatedAt };
        await this.#db
          .insert(platformDailyMetrics)
          .values({ day, metric, currencyCode: currency, ...figure })
          .onConflictDoUpdate({
            target: [
              platformDailyMetrics.day,
              platformDailyMetrics.metric,
              platformDailyMetrics.currencyCode,
            ],
            set: figure,
          });
        written += 1;
      }
    }
    return written;
  }
}
