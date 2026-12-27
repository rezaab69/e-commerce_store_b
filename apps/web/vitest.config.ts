import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        // Routes and the proxy run inside Next.js; the end-to-end tests cover them.
        'src/app/**',
        'src/proxy.ts',
        'src/request.ts',
        'src/components/**',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
