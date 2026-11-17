import pg from 'pg';

/**
 * Runs `fn` on a connection inside a transaction that is always rolled back, so nothing the test
 * writes outlives it (testing strategy §7). For code that opens its own transactions, isolate by
 * giving each test its own store instead.
 */
export async function withRollback<T>(
  url: string,
  fn: (client: pg.ClientBase) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('BEGIN');
    return await fn(client);
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  }
}
