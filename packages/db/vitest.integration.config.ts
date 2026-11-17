import { defineConfig } from 'vitest/config';

// PostgreSQL in Docker, started and migrated once for the run (test/global-setup.ts). The files
// share that database, so they run one after another.
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
