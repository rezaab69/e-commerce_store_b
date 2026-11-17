import type { InfraEnv } from './env.ts';
import type { Docker } from './process.ts';

/** psql in the postgres container, as the superuser, reading the script from standard input. */
export const PSQL_ARGS: readonly string[] = Object.freeze([
  'exec',
  '-T',
  'postgres',
  'psql',
  '--no-psqlrc',
  '--quiet',
  '--tuples-only',
  '--no-align',
  '--set=ON_ERROR_STOP=1',
  '--username=postgres',
  '--dbname=postgres',
  '--file=-',
]);

/**
 * The psql variables infra/docker/postgres/bootstrap.sql uses, followed by the SQL. Quoting the
 * values needs no escaping: the environment schema admits only URL-safe characters in them.
 * Passing them on standard input keeps the passwords out of process listings.
 */
export function psqlScript(config: InfraEnv, sql: string): string {
  const variables = {
    db_name: config.SB_POSTGRES_DB,
    migrator_password: config.SB_MIGRATOR_PASSWORD,
    runtime_password: config.SB_RUNTIME_PASSWORD,
    system_password: config.SB_SYSTEM_PASSWORD,
  };
  return [
    ...Object.entries(variables).map(([name, value]) => `\\set ${name} '${value}'`),
    sql,
  ].join('\n');
}

/** Runs the bootstrap SQL and returns the summary line it prints. */
export async function bootstrapPostgres(
  docker: Docker,
  config: InfraEnv,
  sql: string,
): Promise<string> {
  const result = await docker(PSQL_ARGS, { input: psqlScript(config, sql), capture: true });
  if (result.code !== 0) {
    throw new Error(`psql exited with code ${result.code}; its messages are above`);
  }
  return result.stdout.trim();
}
