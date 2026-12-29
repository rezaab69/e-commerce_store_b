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
      // It decides what a person still has to look at: covered like the theme SDK.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
