import { defineConfig, devices } from '@playwright/test';

/**
 * The storefront's quality gates (testing strategy §5.7; P3-WP10), against a production build:
 * Next.js's development server sends other JavaScript and never caches. The API, its worker and
 * `next start` must already run, the storefront with `WEB_VITALS_SAMPLE_RATE=1`, and the built
 * admin (`vite preview`) for the editor's timings (NFR-PERF-08, P5-WP3); the setup
 * creates a store to measure and writes where it is to `.quality/store.json`, which Lighthouse
 * (`quality/lighthouse.ts`) reads next. `pnpm --filter @sb/e2e test:quality` runs both.
 */
export default defineConfig({
  testDir: './quality',
  outputDir: './test-results/quality',
  // Testing strategy §9: an unreliable test is fixed or quarantined, never retried.
  retries: 0,
  // One page at a time, so that no measurement competes with another for the machine.
  workers: 1,
  reporter: 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'setup', testMatch: 'store.setup.ts' },
    {
      name: 'quality',
      testMatch: '*.quality.ts',
      // NFR-PERF-01 and NFR-PERF-06 are about phones.
      use: { ...devices['Pixel 7'] },
      dependencies: ['setup'],
    },
  ],
});
