// The system data source (data model §1.1): the `sb_system` role, which bypasses row-level
// security, for cross-store system jobs, seeds and the platform console. Only designated system
// code may import this module; dependency-cruiser enforces it (`db-system-data-source-restricted`).
import type { Brand } from '@sb/core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import {
  type Connection,
  type ConnectionOptions,
  drizzleOf,
  openPool,
  type Schema,
} from './connection.ts';

/** Not accepted by `withStore`: row-level security does not apply to this role. */
export type SystemDatabase = Brand<NodePgDatabase<Schema>, 'SystemDatabase'>;

export function createSystemDatabase(options: ConnectionOptions): Connection<SystemDatabase> {
  const pool = openPool(options);
  return {
    // Verified boundary: the caller passes the system role's URL; the brand records its purpose.
    db: drizzleOf(pool) as SystemDatabase,
    pool,
    close: () => pool.end(),
  };
}
