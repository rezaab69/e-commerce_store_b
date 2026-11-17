// The seed framework with a real database: the same rows, the same ids, on every run.
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { defineSeed, runSeeds } from './seed/seed.ts';
import { createSystemDatabase } from './system.ts';

const { database } = inject('testServices');

async function asMigrator(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: database.migrator });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

const system = createSystemDatabase({
  url: database.system,
  applicationName: 'sb-test-seed',
  onIdleError: () => undefined,
});

const probes = defineSeed({
  name: 'probes',
  run: async ({ db, ids }) => {
    for (const label of ['first', 'second', 'third']) {
      await db.execute(
        sql`insert into platform.seed_probes (id, label) values (${ids.next()}, ${label}) on conflict (id) do nothing`,
      );
    }
  },
});

beforeAll(async () => {
  await asMigrator('create table platform.seed_probes (id uuid primary key, label text not null)');
});

afterAll(async () => {
  await system.close();
  await asMigrator('drop table platform.seed_probes');
});

describe('runSeeds', () => {
  it('creates the same rows with the same ids on every run', async () => {
    const rows = async (): Promise<unknown[]> =>
      (await system.db.execute(sql`select id, label from platform.seed_probes order by label`))
        .rows;

    await runSeeds([probes], system.db);
    const first = await rows();
    await runSeeds([probes], system.db);

    expect(first).toHaveLength(3);
    expect(await rows()).toEqual(first);
  });
});
