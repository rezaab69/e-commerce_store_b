import { applyMigrations, readMigrations } from '@sb/db';
import { createTestServicesSetup } from '@sb/testing';

// PostgreSQL and Valkey in Docker, started and migrated once for the run (P0.4.6).
export const { setup, teardown } = createTestServicesSetup(async ({ database }) => {
  await applyMigrations(database.migrator, readMigrations());
});
