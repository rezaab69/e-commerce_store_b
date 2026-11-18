import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.ts',
        // The entry point and its process adapters only connect the gates to pnpm, Docker, Git
        // and the file system; the pipeline runs them on every pull request.
        'src/cli.ts',
        'src/env.ts',
        'src/process.ts',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // The gates decide whether a change may merge, so they are held above the 80% floor of
      // other tooling (testing strategy §4).
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
