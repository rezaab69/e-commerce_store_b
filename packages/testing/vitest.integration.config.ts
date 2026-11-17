import { defineConfig } from 'vitest/config';

// Starts PostgreSQL and Valkey in Docker once for the run (test/global-setup.ts).
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
