import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      // `cli.ts` hands the process to `run.ts`. The preview's pages are compiled by the Vite of
      // the theme they show, outside this run; `dev.test.ts` asks for them over HTTP.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/cli.ts', 'src/index.ts', 'src/preview/*.tsx'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      thresholds: { branches: 70, functions: 80, lines: 80, statements: 80 },
    },
  },
});
