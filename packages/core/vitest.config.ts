import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: ['src/**/*.test.ts'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Money lives in this package: testing strategy §4 requires at least 95% branch coverage.
      thresholds: { branches: 95, functions: 95, lines: 95, statements: 95 },
    },
  },
});
