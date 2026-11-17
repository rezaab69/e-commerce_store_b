import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      // The entry point only hands its arguments to generateModule and prints the result.
      exclude: ['src/**/*.test.ts', 'src/cli.ts'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: at least 80% line coverage outside the money and domain code.
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
