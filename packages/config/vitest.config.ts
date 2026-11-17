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
      // Every process trusts this code to refuse a bad configuration, so it is held to the
      // same floor as the shared kernel.
      thresholds: { branches: 95, functions: 95, lines: 95, statements: 95 },
    },
  },
});
