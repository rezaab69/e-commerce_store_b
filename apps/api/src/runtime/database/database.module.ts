// The PostgreSQL pool of the runtime role (data model §1.1). P0-WP4 builds the tenant transaction
// helper `withStore` and the unit of work on top of it.
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { DependencyCheck } from '../health/readiness.ts';
import { API_ENV, DATABASE_POOL, LOGGER } from '../tokens.ts';

function createDatabasePool(env: ApiEnv, logger: Logger): Pool {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: 'sb-api',
  });
  // An idle client that loses its connection reports it here; unheard, it would crash the process.
  pool.on('error', (error) => {
    logger.error({ event: 'database.client_error', err: error }, 'An idle database client failed');
  });
  return pool;
}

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
class DatabasePoolCloser implements OnApplicationShutdown {
  readonly #pool: Pool;

  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.#pool = pool;
  }

  // NestJS calls this after the HTTP server has stopped, so requests still in flight keep the pool.
  async onApplicationShutdown(): Promise<void> {
    await this.#pool.end();
  }
}

@Global()
@Module({
  providers: [
    { provide: DATABASE_POOL, inject: [API_ENV, LOGGER], useFactory: createDatabasePool },
    DatabasePoolCloser,
  ],
  exports: [DATABASE_POOL],
})
export class DatabaseModule {}
