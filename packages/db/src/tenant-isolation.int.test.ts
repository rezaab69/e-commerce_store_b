// The P0-WP4 smoke test: a tenant row is invisible without the store setting and with the wrong
// one. P0 has no tenant table yet, so the test creates one with exactly the conventions of data
// model §1.3, through the real tenant.current_store_id() of the migrations.
import { createUuidV7Generator, type Uuid } from '@sb/core';
import { withRollback } from '@sb/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createDatabase } from './connection.ts';
import { createSystemDatabase } from './system.ts';
import { withStore } from './tenant.ts';
import { findTenantTableProblems } from './tenant-tables.ts';

const { database } = inject('testServices');

const PROBE_TABLE = `
create table tenant.isolation_probes (
  id uuid primary key default uuidv7(),
  store_id uuid not null,
  label text not null,
  constraint isolation_probes_store_id_id_key unique (store_id, id)
);
alter table tenant.isolation_probes enable row level security;
alter table tenant.isolation_probes force row level security;
create policy store_isolation on tenant.isolation_probes
  using (store_id = (select tenant.current_store_id()))
  with check (store_id = (select tenant.current_store_id()));`;

async function asMigrator(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: database.migrator });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

const ids = createUuidV7Generator();
const storeA: Uuid = ids.next();
const storeB: Uuid = ids.next();
// One connection, so the test can show that the store setting does not survive its transaction.
const runtime = createDatabase({
  url: database.runtime,
  applicationName: 'sb-test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const system = createSystemDatabase({
  url: database.system,
  applicationName: 'sb-test-system',
  onIdleError: () => undefined,
});

const count = sql`select count(*)::int as count from tenant.isolation_probes`;

function countOf(result: { rows: Record<string, unknown>[] }): unknown {
  return result.rows[0]?.count;
}

beforeAll(async () => {
  await asMigrator(PROBE_TABLE);
  await withStore(runtime.db, storeA, async (tx) => {
    await tx.execute(
      sql`insert into tenant.isolation_probes (store_id, label) values (${storeA}, 'a')`,
    );
  });
});

afterAll(async () => {
  await Promise.all([runtime.close(), system.close()]);
  await asMigrator('drop table tenant.isolation_probes');
});

describe('row-level security on a tenant table', () => {
  it('shows a store its own rows inside withStore', async () => {
    await expect(
      withStore(runtime.db, storeA, async (tx) => countOf(await tx.execute(count))),
    ).resolves.toBe(1);
  });

  it('shows no row without the store setting', async () => {
    expect(countOf(await runtime.db.execute(count))).toBe(0);
  });

  it('shows no row of another store, and cannot change them', async () => {
    const result = await withStore(runtime.db, storeB, async (tx) => ({
      visible: countOf(await tx.execute(count)),
      updated: (await tx.execute(sql`update tenant.isolation_probes set label = 'changed'`))
        .rowCount,
      deleted: (await tx.execute(sql`delete from tenant.isolation_probes`)).rowCount,
    }));

    expect(result).toEqual({ visible: 0, updated: 0, deleted: 0 });
  });

  it('refuses to write a row for another store, or without a store', async () => {
    // Drizzle wraps the database error; PostgreSQL's own message is its cause.
    const refusedByPolicy = {
      cause: { message: expect.stringMatching(/violates row-level security policy/) as unknown },
    };

    await expect(
      withStore(runtime.db, storeA, (tx) =>
        tx.execute(
          sql`insert into tenant.isolation_probes (store_id, label) values (${storeB}, 'b')`,
        ),
      ),
    ).rejects.toMatchObject(refusedByPolicy);
    await expect(
      runtime.db.execute(
        sql`insert into tenant.isolation_probes (store_id, label) values (${storeA}, 'x')`,
      ),
    ).rejects.toMatchObject(refusedByPolicy);
  });

  it('ends the store setting with the transaction', async () => {
    await withStore(runtime.db, storeA, (tx) => tx.execute(sql`select 1`));

    const result = await runtime.db.execute(
      sql`select coalesce(current_setting('app.store_id', true), '') as setting`,
    );
    expect(result.rows[0]?.setting).toBe('');
    expect(countOf(await runtime.db.execute(count))).toBe(0);
  });

  it('lets the system data source see every store', async () => {
    expect(countOf(await system.db.execute(count))).toBe(1);
  });
});

describe('the store audit trail (security §12)', () => {
  const entry = (store: Uuid) =>
    sql`insert into tenant.audit_logs (store_id, occurred_at, actor_type, action, resource_type)
        values (${store}, now(), 'system', 'store.updated', 'store')`;
  const entries = sql`select count(*)::int as count from tenant.audit_logs`;

  it('keeps each store to its own entries, in every partition', async () => {
    await withStore(runtime.db, storeA, (tx) => tx.execute(entry(storeA)));

    const seen = await withStore(runtime.db, storeB, async (tx) =>
      countOf(await tx.execute(entries)),
    );
    const own = await withStore(runtime.db, storeA, async (tx) =>
      countOf(await tx.execute(entries)),
    );

    expect([own, seen]).toEqual([1, 0]);
    await expect(
      withStore(runtime.db, storeB, (tx) => tx.execute(entry(storeA))),
    ).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/violates row-level security policy/) as unknown },
    });
  });

  it('gives a partition the maintenance job adds the policy of its parent', async () => {
    const policy = await withRollback(database.system, async (client) => {
      await client.query(
        "select platform.create_monthly_partitions('tenant.audit_logs', (now() + interval '14 months')::date, 1)",
      );
      const { rows } = await client.query<{ forced: boolean; policies: string }>(
        `select c.relforcerowsecurity as forced,
                (select count(*) from pg_policy p where p.polrelid = c.oid)::text as policies
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'tenant'
            and c.relname = to_char(now() + interval '14 months', '"audit_logs_y"YYYY"m"MM')`,
      );
      return rows[0];
    });

    expect(policy).toEqual({ forced: true, policies: '1' });
  });
});

describe('findTenantTableProblems', () => {
  it('finds nothing in the migrated schema with a conforming table', async () => {
    await expect(
      withRollback(database.superuser, (client) => findTenantTableProblems(client)),
    ).resolves.toEqual([]);
  });

  it('finds every missing part of a broken table', async () => {
    const problems = await withRollback(database.migrator, async (client) => {
      await client.query(
        'create table tenant.broken (id uuid primary key, label text); ' +
          'create table tenant.child (id uuid primary key, store_id uuid not null, broken_id uuid references tenant.broken (id), unique (store_id, id)); ' +
          'alter table tenant.child enable row level security; alter table tenant.child force row level security; ' +
          'create policy store_isolation on tenant.child using (store_id = (select tenant.current_store_id())) with check (store_id = (select tenant.current_store_id()));',
      );
      return findTenantTableProblems(client);
    });

    expect(problems).toEqual([
      'tenant.broken has no store_id uuid NOT NULL',
      'tenant.broken has no UNIQUE (store_id, id)',
      'tenant.broken does not enable row-level security',
      'tenant.broken does not force row-level security',
      'tenant.broken lacks the store_isolation policy',
      'tenant.child has a foreign key that does not start with store_id (child_broken_id_fkey)',
    ]);
  });

  it('accepts a partitioned table keyed by its partition key, and nothing less', async () => {
    const problems = await withRollback(database.migrator, async (client) => {
      for (const [name, key] of [
        ['good_log', 'store_id, id, occurred_at'],
        ['bad_log', 'store_id, occurred_at, id'],
      ] as const) {
        await client.query(
          `create table tenant.${name} (id uuid not null, store_id uuid not null, occurred_at timestamptz not null, primary key (${key})) partition by range (occurred_at);
           alter table tenant.${name} enable row level security; alter table tenant.${name} force row level security;
           create policy store_isolation on tenant.${name} using (store_id = (select tenant.current_store_id())) with check (store_id = (select tenant.current_store_id()));`,
        );
      }
      return findTenantTableProblems(client);
    });

    expect(problems).toEqual(['tenant.bad_log has no UNIQUE (store_id, id)']);
  });
});
