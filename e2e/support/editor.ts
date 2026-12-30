// Opens the visual editor as a merchant does, and finds its parts.
import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { submitPastRateLimit } from './auth-screens.ts';
import { createStore, signedUpMerchant } from './merchant.ts';
import { ADMIN_URL } from './urls.ts';

const PASSWORD = 'lamps and candles 2026';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

export interface Editor {
  readonly structure: Locator;
  readonly inspector: Locator;
  /** The storefront itself, in a frame of another origin. */
  readonly preview: FrameLocator;
  /** A new store's sections in the preview, by template and type. */
  readonly sectionOf: (template: string, type: string) => Locator;
  /** Of the store the editor is open for. */
  readonly handle: string;
}

/** Makes a store named "Candle Corner" and opens its theme from the themes screen. */
export async function openEditor(page: Page, info: TestInfo, prefix: string): Promise<Editor> {
  const project = info.project.name;
  const email = `${prefix}-${project}-${RUN}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Candle Corner',
    handle: `${prefix}-${project}-${RUN}`,
    defaultLocale: 'en',
  });
  await page.goto(`${ADMIN_URL}/stores/${store.id}/online-store/themes`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Sign in', exact: true }),
    '/auth/v1/login',
  );
  await page.getByRole('link', { name: 'Customize' }).click();

  const preview = page.frameLocator('iframe[title="Preview of the store"]');
  await expect(preview.locator('main')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Loading the preview…')).toBeHidden({ timeout: 30_000 });
  return {
    structure: page.getByRole('navigation', { name: 'Structure' }),
    inspector: page.getByRole('complementary', { name: 'Inspector' }),
    preview,
    sectionOf: (template, type) =>
      preview.locator(`[data-sb-template="${template}"][data-sb-section-type="${type}"]`),
    handle: store.handle,
  };
}

/** Opens or closes a side pane where the screen is too narrow to show it beside the preview. */
async function showPane(page: Page, name: 'Structure' | 'Inspector', shown: boolean) {
  const toggle = page.getByRole('button', { name, exact: true });
  if (!(await toggle.isVisible())) return;
  if ((await toggle.getAttribute('aria-expanded')) !== String(shown)) await toggle.click();
}

export const showStructure = (page: Page, shown: boolean): Promise<void> =>
  showPane(page, 'Structure', shown);

export const showInspector = (page: Page, shown: boolean): Promise<void> =>
  showPane(page, 'Inspector', shown);
