import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: ['src/**/*.test.{ts,tsx}'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: front-end code at least 70%; presentation is covered by end-to-end
      // and visual tests (P3-WP10).
      thresholds: { branches: 70, functions: 70, lines: 70, statements: 70 },
    },
  },
});
