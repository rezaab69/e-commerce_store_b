import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src', 'scripts'],
      exclude: ['src/**/*.test.ts', 'src/generated'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Programs of other people run on it, and get a fix only when they update.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
