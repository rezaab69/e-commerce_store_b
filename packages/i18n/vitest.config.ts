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
      // Money is displayed through these formatters, so they share the floor of money code
      // (testing strategy §4).
      thresholds: { branches: 95, functions: 95, lines: 95, statements: 95 },
    },
  },
});
