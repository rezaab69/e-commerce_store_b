// The migrations against a real PostgreSQL 18, migrated once by the global setup.
import { withRollback } from '@sb/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { parseMigration, readMigrations } from './migrations/files.ts';
import { applyMigrations } from './migrations/runner.ts';

const { database } = inject('testServices');

async function query<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

describe('the migrations of this package', () => {
  it('applied to the empty database in order, and apply nothing a second time', async () => {
    const tags = (
      await query<{ tag: string }>(
        database.migrator,
        'select tag from platform.schema_migrations order by tag',
      )
    ).map(({ tag }) => tag);

    expect(tags).toEqual(readMigrations().map(({ tag }) => tag));
    await expect(applyMigrations(database.migrator, readMigrations())).resolves.toEqual({
      applied: [],
      alreadyApplied: tags.length,
    });
  });

  it('partition the outbox by month, a year ahead from this month', async () => {
    const partitions = await query<{ name: string }>(
      database.superuser,
      "select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid where i.inhparent = 'platform.outbox_events'::regclass order by c.relname",
    );
    const [current] = await query<{ name: string }>(
      database.superuser,
      `select to_char(now() at time zone 'UTC', '"outbox_events_y"YYYY"m"MM') as name`,
    );

    expect(partitions).toHaveLength(12);
    expect(partitions[0]?.name).toBe(current?.name);
  });

  it('let the system role add partitions through the maintenance function only', async () => {
    const created = await withRollback(database.system, async (client) => {
      const { rows } = await client.query<{ created: number }>(
        "select platform.create_monthly_partitions('platform.outbox_events', (now() + interval '13 months')::date, 1) as created",
      );
      return rows[0]?.created;
    });

    expect(created).toBe(1);
    await expect(
      withRollback(database.runtime, (client) =>
        client.query(
          "select platform.create_monthly_partitions('platform.outbox_events', now()::date, 1)",
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it.each([
    [
      "insert into platform.outbox_events (aggregate_type, aggregate_id, type, version, payload, occurred_at) values ('store', uuidv7(), 'store.created', 1, '{}', now())",
    ],
    ['update platform.outbox_events set published_at = now() where published_at is null'],
    ["insert into platform.processed_events values ('search-index', uuidv7(), now())"],
    [
      "insert into platform.idempotency_keys (scope, key, request_hash, status, created_at, expires_at) values ('s', 'k', 'h', 'in_progress', now(), now() + interval '1 day')",
    ],
    ['delete from platform.idempotency_keys'],
  ])('let the runtime role run: %s', async (statement) => {
    await expect(
      withRollback(database.runtime, (client) => client.query(statement)),
    ).resolves.toBeDefined();
  });

  it.each([
    ['delete from platform.outbox_events'],
    ['delete from platform.processed_events'],
    ['select * from platform.schema_migrations'],
    ['create table platform.intruder (id int)'],
  ])('refuse the runtime role: %s', async (statement) => {
    await expect(
      withRollback(database.runtime, (client) => client.query(statement)),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('the migration runner', () => {
  const scratch = new URL(database.migrator);
  scratch.pathname = '/runner_scratch';
  const ok = parseMigration(
    '0000_ok',
    "SET LOCAL lock_timeout = '5s';\ncreate table platform.a (id int);",
  );

  beforeAll(async () => {
    await query(database.superuser, 'create database runner_scratch owner sb_migrator');
    await query(scratch.href, 'create schema platform');
  });

  afterAll(async () => {
    await query(database.superuser, 'drop database runner_scratch with (force)');
  });

  it('applies each migration in its own transaction and stops at the first failure', async () => {
    const failing = parseMigration(
      '0001_failing',
      "SET LOCAL lock_timeout = '5s';\ncreate table platform.b (id int);\nselect 1 / 0;",
    );

    await expect(applyMigrations(scratch.href, [ok, failing])).rejects.toThrow(
      '0001_failing, statement 3: division by zero',
    );
    const tables = await query<{ name: string }>(
      scratch.href,
      "select tablename as name from pg_tables where schemaname = 'platform' order by tablename",
    );
    expect(tables.map(({ name }) => name)).toEqual(['a', 'schema_migrations']);
  });

  it('runs a migration marked "-- sb:no-transaction" statement by statement, for concurrent indexes', async () => {
    const concurrent = parseMigration(
      '0001_concurrent',
      "-- sb:no-transaction\nSET lock_timeout = '5s';\nCREATE INDEX CONCURRENTLY a_id_idx ON platform.a (id);",
    );

    await expect(applyMigrations(scratch.href, [ok, concurrent])).resolves.toEqual({
      applied: ['0001_concurrent'],
      alreadyApplied: 1,
    });
    const [index] = await query<{ valid: boolean }>(
      scratch.href,
      "select indisvalid as valid from pg_index where indexrelid = 'platform.a_id_idx'::regclass",
    );
    expect(index?.valid).toBe(true);
  });

  it('refuses a migration that changed after it was applied', async () => {
    await expect(
      applyMigrations(scratch.href, [parseMigration('0000_ok', 'select 2;')]),
    ).rejects.toThrow('0000_ok was changed after it was applied');
  });
});
