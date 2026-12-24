import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        // Routes, the proxy and the start hook run inside Next.js; the end-to-end tests cover them.
        'src/app/**',
        'src/proxy.ts',
        'src/instrumentation.ts',
        'src/instrumentation.node.ts',
        // The request scope and the pages' glue run only in Next.js (React's request cache,
        // `notFound`); the end-to-end tests cover them.
        'src/render/request.ts',
        'src/render/store-page.tsx',
        'src/shopper/request.ts',
        // Hooks of Next.js around `editor/bridge.ts`, which is tested.
        'src/editor/preview-bridge.tsx',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Store resolution decides which store a request reaches, so it is held high.
      thresholds: { branches: 90, functions: 90, lines: 90, statements: 90 },
    },
  },
});
