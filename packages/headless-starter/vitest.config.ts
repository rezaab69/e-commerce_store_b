import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      // `main.tsx` reads the settings and starts the page.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      thresholds: { branches: 70, functions: 80, lines: 80, statements: 80 },
    },
  },
});
