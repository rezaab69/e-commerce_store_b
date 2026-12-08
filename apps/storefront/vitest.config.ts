import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.ts',
        // Routes, the proxy and the start hook run inside Next.js; the end-to-end tests cover them.
        'src/app/**',
        'src/proxy.ts',
        'src/instrumentation.ts',
        'src/instrumentation.node.ts',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Store resolution decides which store a request reaches, so it is held high.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
