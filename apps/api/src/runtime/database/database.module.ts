// The runtime role's data source (data model §1.1) and the unit of work built on it.
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Connection, createDatabase, type RuntimeDatabase } from '@sb/db';
import type { Pool } from 'pg';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { DependencyCheck } from '../health/readiness.ts';
import {
  API_ENV,
  DATABASE,
  DATABASE_CONNECTION,
  DATABASE_POOL,
  IDEMPOTENCY_STORE,
  LOGGER,
} from '../tokens.ts';
import { PlatformAuditTrail } from '../audit/platform-audit-trail.ts';
import { StoreAuditTrail } from '../audit/store-audit-trail.ts';
import { PostgresIdempotencyStore } from './idempotency-store.ts';
import { UnitOfWork } from './unit-of-work.ts';

/** The database is critical: without it the API cannot answer. */
export function databaseCheck(pool: Pool): DependencyCheck {
  return {
    name: 'database',
    critical: true,
    check: async () => {
      await pool.query('select 1');
    },
  };
}

@Injectable()
class DatabaseCloser implements OnApplicationShutdown {
  readonly #connection: Connection<RuntimeDatabase>;

  constructor(@Inject(DATABASE_CONNECTION) connection: Connection<RuntimeDatabase>) {
    this.#connection = connection;
  }

  // NestJS calls this after the HTTP server has stopped, so requests in flight keep the pool.
  async onApplicationShutdown(): Promise<void> {
    await this.#connection.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CONNECTION,
      inject: [API_ENV, LOGGER],
      useFactory: (env: ApiEnv, logger: Logger): Connection<RuntimeDatabase> =>
        createDatabase({
          url: env.DATABASE_URL,
          applicationName: 'sb-api',
          maxConnections: env.DATABASE_POOL_MAX,
          statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
          onIdleError: (error) => {
            logger.error(
              { event: 'database.client_error', err: error },
              'A database connection failed outside a query',
            );
          },
        }),
    },
    {
      provide: DATABASE,
      inject: [DATABASE_CONNECTION],
      useFactory: (connection: Connection<RuntimeDatabase>): RuntimeDatabase => connection.db,
    },
    {
      provide: DATABASE_POOL,
      inject: [DATABASE_CONNECTION],
      useFactory: (connection: Connection<RuntimeDatabase>): Pool => connection.pool,
    },
    DatabaseCloser,
    UnitOfWork,
    StoreAuditTrail,
    PlatformAuditTrail,
    PostgresIdempotencyStore,
    { provide: IDEMPOTENCY_STORE, useExisting: PostgresIdempotencyStore },
  ],
  exports: [
    DATABASE,
    DATABASE_POOL,
    UnitOfWork,
    StoreAuditTrail,
    PlatformAuditTrail,
    PostgresIdempotencyStore,
    IDEMPOTENCY_STORE,
  ],
})
export class DatabaseModule {}
