import { createTestServicesSetup } from '@sb/testing';

import { readMigrations } from '../src/migrations/files.ts';
import { applyMigrations } from '../src/migrations/runner.ts';

// Containers once per run, migrations applied once (P0.4.6).
export const { setup, teardown } = createTestServicesSetup(async ({ database }) => {
  await applyMigrations(database.migrator, readMigrations());
});
