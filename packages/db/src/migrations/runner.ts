// Applies migrations (`pnpm db:migrate`, the pre-deploy job). Unlike drizzle-kit's runner, each
// migration runs in its own transaction, or in none when it is marked "-- sb:no-transaction",
// which CREATE INDEX CONCURRENTLY needs (infrastructure §6.3). An advisory lock keeps two
// runners from applying migrations at the same time.
import { Client } from 'pg';

import {
  type AppliedMigration,
  type Migration,
  MigrationError,
  pendingMigrations,
} from './files.ts';

const MIGRATION_LOCK = 4_715_239_013;

export interface MigrationReport {
  readonly applied: readonly string[];
  readonly alreadyApplied: number;
}

/** Applies the pending migrations as the role of `url`, normally `sb_migrator`. */
export async function applyMigrations(
  url: string,
  migrations: readonly Migration[],
): Promise<MigrationReport> {
  const client = new Client({ connectionString: url, application_name: 'sb-migrate' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS platform.schema_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query<AppliedMigration>(
      'SELECT tag, hash FROM platform.schema_migrations ORDER BY tag',
    );
    const pending = pendingMigrations(migrations, rows);
    for (const migration of pending) await apply(client, migration);
    return { applied: pending.map(({ tag }) => tag), alreadyApplied: rows.length };
  } finally {
    // Ending the session releases the advisory lock.
    await client.end();
  }
}

async function apply(client: Client, migration: Migration): Promise<void> {
  const record = async (): Promise<void> => {
    await client.query('INSERT INTO platform.schema_migrations (tag, hash) VALUES ($1, $2)', [
      migration.tag,
      migration.hash,
    ]);
  };
  if (migration.transactional) {
    await client.query('BEGIN');
    try {
      await runStatements(client, migration);
      await record();
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    return;
  }
  try {
    await runStatements(client, migration);
    await record();
  } finally {
    // Session settings such as lock_timeout end with the migration.
    await client.query('RESET ALL');
  }
}

async function runStatements(client: Client, migration: Migration): Promise<void> {
  for (const [index, statement] of migration.statements.entries()) {
    try {
      await client.query(statement);
    } catch (error) {
      throw new MigrationError(
        `${migration.tag}, statement ${String(index + 1)}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
}
