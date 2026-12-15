import { defineConfig, devices } from '@playwright/test';

/** Where the browser finds the stores domain: the host, from inside the container. */
const HOST = process.env.SB_VISUAL_HOST;

/**
 * Visual baselines of the reference theme (testing strategy §2, P3-WP5): every template and every
 * section, desktop and mobile, left to right and right to left, through the theme playground.
 * Screenshots differ between systems' fonts and renderers, so they are taken and compared only in
 * the Playwright image that `pnpm --filter @sb/e2e test:visual` runs (visual/run.ts), against the
 * development servers of `pnpm dev`. CI compares them from P3.10.3.
 */
export default defineConfig({
  testDir: './visual',
  testMatch: '*.visual.ts',
  outputDir: './test-results/visual',
  snapshotPathTemplate: '{testDir}/baselines/{arg}-{projectName}{ext}',
  retries: 0,
  // One page at a time: the development server compiles and renders each on first use.
  workers: 1,
  reporter: 'list',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      // The development server's indicator is not part of the theme.
      stylePath: './visual/screenshot.css',
    },
  },
  use: {
    trace: 'retain-on-failure',
    ...(HOST === undefined
      ? {}
      : { launchOptions: { args: [`--host-resolver-rules=MAP stores.localhost ${HOST}`] } }),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
