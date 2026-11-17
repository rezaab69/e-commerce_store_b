// The containers of the integration harness, as the global setup starts them.
import { connect } from 'node:net';

import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';

import { withRollback } from './rollback.ts';

const { database, valkeyUrl } = inject('testServices');

async function query<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

describe('the test database', () => {
  it('has the roles, schemas and extensions of the bootstrap', async () => {
    const roles = await query<{ rolname: string; rolbypassrls: boolean }>(
      database.superuser,
      "select rolname, rolbypassrls from pg_roles where rolname like 'sb\\_%' order by rolname",
    );
    const schemas = await query<{ nspname: string }>(
      database.superuser,
      "select nspname from pg_namespace where nspname in ('platform', 'tenant') order by nspname",
    );
    const extensions = await query<{ extname: string }>(
      database.superuser,
      "select extname from pg_extension where extname <> 'plpgsql' order by extname",
    );

    expect(roles).toEqual([
      { rolname: 'sb_migrator', rolbypassrls: false },
      { rolname: 'sb_runtime', rolbypassrls: false },
      { rolname: 'sb_system', rolbypassrls: true },
    ]);
    expect(schemas.map(({ nspname }) => nspname)).toEqual(['platform', 'tenant']);
    expect(extensions.map(({ extname }) => extname)).toEqual(['btree_gin', 'citext', 'pg_trgm']);
  });

  it('accepts each role with its own password', async () => {
    for (const url of [database.migrator, database.runtime, database.system]) {
      const [row] = await query<{ user: string }>(url, 'select current_user as user');
      expect(new URL(url).username).toBe(row?.user);
    }
  });

  it('runs PostgreSQL 18 with native UUIDv7', async () => {
    const [row] = await query<{ version: string; id: string }>(
      database.runtime,
      "select current_setting('server_version') as version, uuidv7()::text as id",
    );

    expect(row?.version).toMatch(/^18\./);
    expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });
});

describe('withRollback', () => {
  it('discards what the test wrote', async () => {
    await withRollback(database.migrator, async (client) => {
      await client.query('create table platform.rollback_probe (id int)');
      await client.query('insert into platform.rollback_probe values (1)');
    });

    const [row] = await query<{ exists: boolean }>(
      database.migrator,
      "select to_regclass('platform.rollback_probe') is not null as exists",
    );
    expect(row?.exists).toBe(false);
  });
});

describe('the test Valkey', () => {
  it('answers PING', async () => {
    const { hostname, port } = new URL(valkeyUrl);
    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect({ host: hostname, port: Number(port) }, () => {
        socket.write('PING\r\n');
      });
      socket.once('data', (data) => {
        resolve(data.toString('utf8'));
        socket.end();
      });
      socket.once('error', reject);
    });

    expect(answer).toBe('+PONG\r\n');
  });
});
