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
      // Every admin call goes through this client (testing strategy §4: front-end logic ≥ 70%;
      // a shared library is held higher).
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
