import { defineConfig, devices } from '@playwright/test';

import {
  ADMIN_URL,
  API_URL,
  CONSOLE_URL,
  STOREFRONT_URL,
  TEST_BANK_URL,
  WEB_URL,
} from './support/urls.ts';

const IN_EVERY_ENGINE = 'passkeys.spec.ts';
const CI = process.env.CI !== undefined && process.env.CI !== '';

/**
 * End-to-end tests across the apps (testing strategy §6). Each test runs on a desktop and a
 * mobile viewport. Playwright starts the API, the admin, the console, the storefront and the site in
 * development mode, or uses the ones `pnpm dev` already runs. The API needs the local services (`pnpm infra:up`).
 */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  forbidOnly: CI,
  // Testing strategy §9: an unreliable test is fixed or quarantined, never retried.
  retries: 0,
  ...(CI ? { workers: 1 } : {}),
  reporter: CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    // WebAuthn is the browser's own code, so passkeys are tried in the other engines too (P8-WP7).
    // Only where they are installed: in CI, or as the README says.
    ...(CI || process.env.ALL_BROWSERS !== undefined
      ? [
          { name: 'firefox', testMatch: IN_EVERY_ENGINE, use: { ...devices['Desktop Firefox'] } },
          { name: 'webkit', testMatch: IN_EVERY_ENGINE, use: { ...devices['Desktop Safari'] } },
        ]
      : []),
  ],
  webServer: [
    {
      // Where the shoppers of the checkout's tests pay (P4-WP7).
      command: 'pnpm --filter @sb/api test-bank',
      url: `${TEST_BANK_URL}/healthz`,
      reuseExistingServer: !CI,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @sb/api dev',
      env: {
        ZARINPAL_SANDBOX_URL: TEST_BANK_URL,
        ZIBAL_TEST_URL: TEST_BANK_URL,
        // The platform's own account, for what merchants pay it (P7-WP2).
        BILLING_ZARINPAL_MERCHANT_ID: '1344b5d4-0048-11e8-94db-005056a205be',
        BILLING_ZARINPAL_MODE: 'test',
      },
      url: `${API_URL}/healthz`,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @sb/admin dev',
      url: ADMIN_URL,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @sb/platform-admin dev',
      url: CONSOLE_URL,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @sb/web dev',
      url: `${WEB_URL}/healthz`,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @sb/storefront dev',
      url: `${STOREFRONT_URL}/healthz`,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
  ],
});
