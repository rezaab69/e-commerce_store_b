import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'src/**/*.int.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.ts',
        // The command line only wires real connections to the functions tested here.
        'src/cli.ts',
        // Code that needs a database is covered by the integration tests.
        'src/connection.ts',
        'src/system.ts',
        'src/migrations/runner.ts',
        'src/tenant-tables.ts',
        // The demo data's rows (seed-demo.int.test.ts); its constants are tested here too.
        'src/seed/demo.ts',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: at least 80% line coverage outside the money and domain code.
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
