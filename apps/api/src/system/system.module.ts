// The worker's system data source (data model §1.1): `sb_system`, which bypasses row-level
// security, for system jobs that act across stores. Only `apps/api/src/system/` may import it
// (dependency-cruiser: db-system-data-source-restricted); the API process never opens it.
import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { invariant } from '@sb/core';
import type { Connection } from '@sb/db';
import { createSystemDatabase, type SystemDatabase } from '@sb/db/system';
import type { Logger } from 'pino';

import type { ApiEnv } from '../env.ts';
import { API_ENV, LOGGER } from '../runtime/tokens.ts';
import { PartitionMaintenanceProcessor } from './partition-maintenance.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

const SYSTEM_CONNECTION = Symbol('SYSTEM_CONNECTION');

@Injectable()
class SystemDatabaseCloser implements OnApplicationShutdown {
  readonly #connection: Connection<SystemDatabase>;

  constructor(@Inject(SYSTEM_CONNECTION) connection: Connection<SystemDatabase>) {
    this.#connection = connection;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#connection.close();
  }
}

@Module({
  providers: [
    {
      provide: SYSTEM_CONNECTION,
      inject: [API_ENV, LOGGER],
      useFactory: (env: ApiEnv, logger: Logger): Connection<SystemDatabase> => {
        invariant(
          env.SYSTEM_DATABASE_URL !== undefined,
          'The worker needs SYSTEM_DATABASE_URL, the address of the sb_system role',
        );
        return createSystemDatabase({
          url: env.SYSTEM_DATABASE_URL,
          applicationName: 'sb-worker-system',
          maxConnections: 2,
          onIdleError: (error) => {
            logger.error(
              { event: 'database.client_error', err: error },
              'An idle system database client failed',
            );
          },
        });
      },
    },
    {
      provide: SYSTEM_DATABASE,
      inject: [SYSTEM_CONNECTION],
      useFactory: (connection: Connection<SystemDatabase>): SystemDatabase => connection.db,
    },
    SystemDatabaseCloser,
    PartitionMaintenanceProcessor,
  ],
  exports: [PartitionMaintenanceProcessor],
})
export class SystemWorkerModule {}
