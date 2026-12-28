import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
    // The rich-text editor's tests type and click letter by letter in jsdom, up to 4 s each on the
    // pipeline's machines; under load that passes the default 5 s.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: ['src/**/*.test.{ts,tsx}'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: front-end logic at least 70%; shared components are held higher.
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
