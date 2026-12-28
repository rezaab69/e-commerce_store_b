// How long data is kept once nobody needs it (security §9; NFR-PRIV-04, P7.6.3): the nightly job for
// what no module deletes by itself. It works across stores, as `sb_system`: old rows go in batches,
// and months of the audit log, the outbox and the visits go as whole partitions, through
// `platform.drop_monthly_partitions`, which refuses to drop anything recent. What modules
// delete by themselves is in the table of security §9.
import { Inject, Injectable } from '@nestjs/common';
import { API_TOKEN_USAGE_DAYS, WEBHOOK_LOG_DAYS } from '@sb/contracts';
import type { Clock } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { type SQL, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';

import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { CLOCK, LOGGER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

const DAY_MS = 86_400_000;
const BATCH = 5_000;
/** A night's work on one table; more wait for the next. */
const BATCHES_PER_RUN = 200;

export const retentionJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.retention',
  payload: z.object({}),
  schedule: '5 4 * * *',
});

/** Partitioned by month: a month goes once all of it is older than `months` or `days`. */
const EXPIRING_PARTITIONS = Object.freeze([
  { table: 'platform.audit_logs', months: 24 },
  { table: 'tenant.audit_logs', months: 24 },
  { table: 'tenant.analytics_events', months: 14 },
  { table: 'platform.outbox_events', days: 30 },
] as const);

/** Rows that go `days` after the moment in `since`; a row without that moment stays. */
const EXPIRING_ROWS = Object.freeze([
  { table: 'platform.staff_sessions', since: 'coalesce(ended_at, expires_at)', days: 30 },
  // Accepted, revoked or expired: the member, if there is one, has a row of their own.
  {
    table: 'platform.invitations',
    since: 'coalesce(accepted_at, revoked_at, expires_at)',
    days: 90,
  },
  // Those who were never invited, or never came, are not kept for ever.
  { table: 'platform.waitlist', since: 'coalesce(invited_at, asked_at)', days: 365 },
  // Longer than an event can be delivered again, or a subscriber would handle it twice.
  { table: 'platform.processed_events', since: 'processed_at', days: 90 },
  // What `API_TOKEN_USAGE_DAYS` promises, with the day itself.
  { table: 'tenant.api_token_usage', since: 'day', days: API_TOKEN_USAGE_DAYS + 1 },
  { table: 'tenant.webhook_deliveries', since: 'created_at', days: WEBHOOK_LOG_DAYS },
  { table: 'tenant.preview_links', since: 'coalesce(revoked_at, expires_at)', days: 30 },
] as const);

interface RetentionReport {
  readonly partitions: readonly string[];
  readonly rows: Readonly<Record<string, number>>;
}

@Injectable()
export class RetentionProcessor implements JobProcessor<typeof retentionJob> {
  readonly job = retentionJob;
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

  /** One table that fails does not keep the others; the job fails after all of them. */
  async process(): Promise<RetentionReport> {
    const now = this.#clock.now();
    const failures: unknown[] = [];
    const partitions: string[] = [];
    const rows: Record<string, number> = {};
    for (const { table, ...period } of EXPIRING_PARTITIONS) {
      try {
        partitions.push(...(await this.#dropMonths(table, before(now, period))));
      } catch (error) {
        failures.push(error);
      }
    }
    for (const { days, since, table } of EXPIRING_ROWS) {
      try {
        rows[table] = await this.#deleteRows(table, sql.raw(since), before(now, { days }));
      } catch (error) {
        failures.push(error);
      }
    }
    this.#logger.info({ event: 'retention.applied', partitions, rows }, 'Expired data was deleted');
    if (failures.length > 0) {
      throw new AggregateError(failures, `${String(failures.length)} table(s) were not cleaned`);
    }
    return { partitions, rows };
  }

  async #dropMonths(table: string, cutoff: string): Promise<readonly string[]> {
    const until = table === 'platform.outbox_events' ? await this.#published(cutoff) : cutoff;
    const { rows } = await this.#db.execute<{ name: string }>(
      sql`SELECT name FROM platform.drop_monthly_partitions(${table}::regclass, ${until}::timestamptz) AS name`,
    );
    return rows.map(({ name }) => name);
  }

  /**
   * An event nobody has published yet keeps its month, however old it is. Asked for in a statement
   * of its own: one that reads the outbox cannot drop its partitions.
   */
  async #published(cutoff: string): Promise<string> {
    const { rows } = await this.#db.execute<{ until: string }>(sql`
      SELECT least(${cutoff}::timestamptz, min(occurred_at))::text AS until
        FROM platform.outbox_events WHERE published_at IS NULL`);
    return rows[0]?.until ?? cutoff;
  }

  async #deleteRows(table: string, since: SQL, cutoff: string): Promise<number> {
    const name = sql.raw(table);
    let deleted = 0;
    for (let batch = 0; batch < BATCHES_PER_RUN; batch += 1) {
      const { rowCount } = await this.#db.execute(sql`
        DELETE FROM ${name} WHERE ctid = ANY (ARRAY(
          SELECT ctid FROM ${name} WHERE ${since} < ${cutoff}::timestamptz LIMIT ${BATCH}))`);
      deleted += rowCount ?? 0;
      if ((rowCount ?? 0) < BATCH) break;
    }
    return deleted;
  }
}

/** The moment `period` before `now`, as the statements take it. */
function before(now: Date, period: { readonly days?: number; readonly months?: number }): string {
  const cutoff = new Date(now.getTime() - (period.days ?? 0) * DAY_MS);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - (period.months ?? 0));
  return cutoff.toISOString();
}
