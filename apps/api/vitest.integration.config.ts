import { defineConfig } from 'vitest/config';

// Integration tests run against PostgreSQL and Valkey in Docker, started and migrated once for
// the run (test/global-setup.ts), so they depend neither on `pnpm infra:up` nor on apps/api/.env.
// The files share those services, so they run one after another.
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // Tests run with telemetry, as the processes do.
    setupFiles: ['reflect-metadata', 'test/telemetry-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
