import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    // Type-level tests (`*.test-d.ts`): what a theme author's settings, blocks and loader data
    // infer to, checked by the compiler (P3-WP1 Verify).
    typecheck: { enabled: true, include: ['src/**/*.test-d.ts'] },
    coverage: {
      provider: 'v8',
      include: ['src'],
      // The command-line entry is a thin wrapper, run by its own test in a child process.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.test-d.ts', 'src/cli/manifest.ts'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: `packages/theme-sdk` at least 90% line coverage.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
