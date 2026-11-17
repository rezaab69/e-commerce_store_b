import type { Brand } from '@sb/core';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from './schema/index.ts';

export type Schema = typeof schema;

/**
 * The runtime data source: the `sb_runtime` role, which row-level security confines to the store
 * of the current transaction. Tenant queries run through `withStore` (data model §1.3).
 */
export type RuntimeDatabase = Brand<NodePgDatabase<Schema>, 'RuntimeDatabase'>;

export interface ConnectionOptions {
  readonly url: string;
  /** Shown in `pg_stat_activity`, for example `sb-api`. */
  readonly applicationName: string;
  readonly maxConnections?: number;
  /** An idle connection that fails reports here; without a listener it would end the process. */
  readonly onIdleError: (error: Error) => void;
}

export interface Connection<D> {
  readonly db: D;
  readonly pool: Pool;
  readonly close: () => Promise<void>;
}

export function openPool(options: ConnectionOptions): Pool {
  const pool = new Pool({
    connectionString: options.url,
    application_name: options.applicationName,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  pool.on('error', options.onIdleError);
  return pool;
}

export function drizzleOf(pool: Pool): NodePgDatabase<Schema> {
  return drizzle({ client: pool, schema, casing: 'snake_case' });
}

/** The runtime data source, for the API and the worker. */
export function createDatabase(options: ConnectionOptions): Connection<RuntimeDatabase> {
  const pool = openPool(options);
  return {
    // Verified boundary: the caller passes the runtime role's URL; the brand records its purpose.
    db: drizzleOf(pool) as RuntimeDatabase,
    pool,
    close: () => pool.end(),
  };
}
