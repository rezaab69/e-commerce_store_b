import { defineConfig } from 'vitest/config';

// Integration tests run against the local services of `pnpm infra:up`; the connection settings
// come from apps/api/.env and the shell, as for the API itself. The files share those services,
// so they run one after another.
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    setupFiles: ['reflect-metadata'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
