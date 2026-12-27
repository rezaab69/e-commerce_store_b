import type { Brand } from '@sb/core';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import { drizzle, type NodePgDatabase, NodePgSession } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';

import * as schema from './schema/index.ts';

export type Schema = typeof schema;
type Tables = ExtractTablesWithRelations<Schema>;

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
  /** Ends a statement, or a transaction that does nothing, after so long: it holds a connection. */
  readonly statementTimeoutMs?: number;
  /** A connection that fails outside a query reports here, whether it is idle or in use. */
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
    ...(options.statementTimeoutMs === undefined
      ? {}
      : {
          statement_timeout: options.statementTimeoutMs,
          idle_in_transaction_session_timeout: options.statementTimeoutMs,
        }),
  });
  // Without a listener, the error of a connection ends the process. The pool listens to those that
  // are idle; one that the server ends inside a transaction, between two queries, has nobody.
  const reported = new WeakSet<Error>();
  const report = (error: Error): void => {
    if (reported.has(error)) return;
    reported.add(error);
    options.onIdleError(error);
  };
  pool.on('error', report);
  pool.on('connect', (client) => {
    client.on('error', report);
  });
  return pool;
}

/**
 * drizzle-orm's data source over the pool, except for how a transaction gets its connection. Its own
 * way (0.45) sends `begin` before the `try` that gives the connection back, so each one that broke
 * just before, as they do in a failover, was lost to the pool for good.
 */
export function drizzleOf(pool: Pool): NodePgDatabase<Schema> {
  const db = drizzle({ client: pool, schema, casing: 'snake_case' });
  const dialect = new PgDialect({ casing: 'snake_case' });
  const { schema: tables, fullSchema, tableNamesMap } = db._;
  const relational =
    tables === undefined ? undefined : { schema: tables, fullSchema, tableNamesMap };
  const transaction: typeof db.transaction = async (work, config) => {
    const client = await pool.connect();
    try {
      // On one connection, which is not the session's to give back.
      const session = new NodePgSession<Schema, Tables>(client, dialect, relational);
      return await session.transaction(work, config);
    } finally {
      // The pool drops one that is broken.
      client.release();
    }
  };
  return Object.assign(db, { transaction });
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
