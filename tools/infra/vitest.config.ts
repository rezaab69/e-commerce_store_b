import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      // The entry point only hands process.argv to run(); cli.test.ts runs it in a child
      // process, which coverage does not see.
      exclude: ['src/**/*.test.ts', 'src/cli.ts'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: at least 80% line coverage outside the money and domain code.
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
