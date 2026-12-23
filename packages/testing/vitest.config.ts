import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: [...configDefaults.exclude, 'src/**/*.int.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      // Containers and connections are exercised by the integration tests; the media and search
      // services and the mailbox by the API's (apps/api/src/modules/media/media.int.test.ts,
      // apps/api/src/modules/search/search.int.test.ts, and notifications.int.test.ts).
      exclude: [
        'src/**/*.test.ts',
        'src/services.ts',
        'src/rollback.ts',
        'src/media.ts',
        'src/search.ts',
        'src/mailbox.ts',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
