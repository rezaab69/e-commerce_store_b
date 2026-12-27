// Retention against PostgreSQL (P7.6.3; security §9): expired months and rows go, everything that
// is still kept stays, and the drop function refuses what is recent whoever asks.
import { manualClock, systemClock } from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createLogger } from '../runtime/logging/logger.ts';
import { RetentionProcessor } from './retention.ts';

const { database } = inject('testServices');
const DAY_MS = 86_400_000;
const now = systemClock.now();
const daysAgo = (days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();

const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
let system: Pool;

const logger = createLogger({
  service: 'worker',
  level: 'silent',
  environment: 'test',
  version: '0',
});
const run = () =>
  new RetentionProcessor(systemDatabase.db, manualClock(now.toISOString()), logger).process();

/** The partition of `table` that holds the day `days` ago, made as the maintenance job makes it. */
async function monthOf(table: string, days: number): Promise<string> {
  await system.query('SELECT platform.create_monthly_partitions($1::regclass, $2::date, 1)', [
    table,
    daysAgo(days).slice(0, 10),
  ]);
  const at = new Date(daysAgo(days));
  const month = String(at.getUTCMonth() + 1).padStart(2, '0');
  return `${table.slice(table.indexOf('.') + 1)}_y${String(at.getUTCFullYear())}m${month}`;
}

const exists = async (table: string): Promise<boolean> =>
  (await system.query<{ found: boolean }>('SELECT to_regclass($1) IS NOT NULL AS found', [table]))
    .rows[0]?.found ?? false;

beforeAll(() => {
  system = new Pool({ connectionString: database.system });
});

afterAll(async () => {
  await Promise.all([system.end(), systemDatabase.close()]);
});

describe('what is older than it is kept (P7.6.3)', () => {
  it('drops the months that are over, and keeps the others', async () => {
    const gone = [
      await monthOf('platform.audit_logs', 800),
      await monthOf('tenant.audit_logs', 800),
      await monthOf('tenant.analytics_events', 500),
      await monthOf('platform.outbox_events', 100),
    ];
    const kept = [
      `platform.${await monthOf('platform.audit_logs', 600)}`,
      `tenant.${await monthOf('tenant.audit_logs', 600)}`,
      `tenant.${await monthOf('tenant.analytics_events', 300)}`,
    ];

    const { partitions } = await run();

    expect(partitions).toEqual(expect.arrayContaining(gone));
    for (const table of kept) expect(await exists(table), table).toBe(true);
    expect((await run()).partitions).toEqual([]);
  });

  it('keeps a month of the outbox with an event that nobody has published', async () => {
    const month = `platform.${await monthOf('platform.outbox_events', 100)}`;
    await system.query(
      `INSERT INTO platform.outbox_events (aggregate_type, aggregate_id, type, version, payload, occurred_at)
       VALUES ('store', uuidv7(), 'test.unpublished', 1, '{}', $1)`,
      [daysAgo(100)],
    );

    await run();
    expect(await exists(month)).toBe(true);

    await system.query(
      `UPDATE platform.outbox_events SET published_at = now() WHERE type = 'test.unpublished'`,
    );
    await run();
    expect(await exists(month)).toBe(false);
  });

  it('deletes expired rows and no others', async () => {
    for (const days of [91, 89]) {
      await system.query(
        `INSERT INTO platform.processed_events (consumer, event_id, processed_at)
         VALUES ('retention', uuidv7(), $1)`,
        [daysAgo(days)],
      );
    }

    const { rows } = await run();

    expect(rows['platform.processed_events']).toBe(1);
    const left = await system.query(
      `SELECT 1 FROM platform.processed_events WHERE consumer = 'retention'`,
    );
    expect(left.rowCount).toBe(1);
  });
});

describe('the function that drops months', () => {
  it('drops nothing recent, whatever it is asked', async () => {
    const recent = `tenant.${await monthOf('tenant.audit_logs', 200)}`;
    await system.query(
      `SELECT platform.drop_monthly_partitions('tenant.audit_logs', now() + interval '10 years')`,
    );
    expect(await exists(recent)).toBe(true);
  });

  it('is not for the role of the application, nor for other tables', async () => {
    const runtime = new Pool({ connectionString: database.runtime });
    await expect(
      runtime.query(`SELECT platform.drop_monthly_partitions('tenant.audit_logs', now())`),
    ).rejects.toThrow('permission denied');
    await runtime.end();
    await expect(
      system.query(`SELECT platform.drop_monthly_partitions('tenant.orders', now())`),
    ).rejects.toThrow('not a partitioned table');
  });
});
