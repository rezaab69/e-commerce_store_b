// What bounds a query (infrastructure §11, P7.7.3): a statement that takes too long, or a
// transaction in which nothing happens, gives its connection back, and the process goes on.
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';

import { createDatabase } from './connection.ts';

const { database } = inject('testServices');
const errors: Error[] = [];
const limited = createDatabase({
  url: database.runtime,
  applicationName: 'test-limited',
  maxConnections: 1,
  statementTimeoutMs: 300,
  onIdleError: (error) => {
    errors.push(error);
  },
});

afterAll(async () => {
  await limited.close();
});

const answers = async (): Promise<number> => {
  const { rows } = await limited.db.execute<{ one: number }>(sql`SELECT 1 AS one`);
  return rows[0]?.one ?? 0;
};

describe('a connection with a time limit', () => {
  it('ends a statement that takes longer, and serves the next one', async () => {
    await expect(limited.db.execute(sql`SELECT pg_sleep(5)`)).rejects.toMatchObject({
      cause: { code: '57014' },
    });
    expect(await answers()).toBe(1);
  });

  it('ends a transaction that does nothing, without ending the process', async () => {
    const idle = limited.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1`);
      await new Promise((resolve) => {
        setTimeout(resolve, 900);
      });
      await tx.execute(sql`SELECT 1`);
    });
    await expect(idle).rejects.toThrow();
    expect(errors[0]).toMatchObject({ code: '25P03' });
    expect(await answers()).toBe(1);
  });
});

describe('a transaction that cannot begin', () => {
  it('gives its connection back: each failover would cost one for good', async () => {
    // As when the connection ended just before; the database refuses this `begin` every time.
    const refused = limited.db.transaction(() => Promise.resolve(), {
      isolationLevel: 'nonsense' as 'serializable',
    });
    await expect(refused).rejects.toThrow();
    // The pool has one connection.
    expect(await answers()).toBe(1);
    expect(limited.pool.idleCount).toBe(1);
  });
});
