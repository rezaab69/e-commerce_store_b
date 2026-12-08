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
      // Redaction of telemetry and errors is a security control (security §6): held above the
      // 80% floor of testing strategy §4.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
