// P3-WP6 Verify: a color changed in Online store → Themes, and a menu changed in Content → Menus,
// are on the storefront within five seconds of being published (or, for a menu, saved), through
// the admin's screens. The screens pass axe on the way.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

const PASSWORD = 'lamps and candles 2026';
const VISIBLE_WITHIN = 5_000;

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Reloads the storefront page until `check` passes, for at most five seconds. */
async function onStorefrontWithin(page: Page, check: () => Promise<void>): Promise<number> {
  const started = performance.now();
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: VISIBLE_WITHIN, intervals: [250] });
  return performance.now() - started;
}

test.describe.serial('online store', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  let email = '';
  let storeId = '';
  let handle = '';

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    email = `online-${project}-${RUN}@example.test`;
    const merchant = await signedUpMerchant(email);
    const store = await createStore(merchant, {
      name: 'Candle Corner',
      handle: `os-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    storeId = store.id;
    handle = store.handle;
  });

  test('a color and a menu changed in the admin are on the storefront within five seconds', async ({
    page,
    browser,
  }) => {
    // The storefront in its own tab, compiled and showing the defaults before anything changes.
    const storefront = await browser.newPage();
    await storefront.goto(storeUrl(handle, '/'));
    const header = storefront.locator('[data-sb-section-type="header"]');
    // The header holds the menu twice, for wide and for narrow screens, where it is in a closed
    // disclosure: in the page, not yet shown.
    const menuLink = (name: string) =>
      header.getByRole('link', { name, includeHidden: true }).first();
    await expect(menuLink('Catalog')).toBeAttached();
    await expect(storefront.locator('html')).not.toHaveAttribute(
      'style',
      /--sb-color-accent:\s*#b91c1c/,
    );

    await page.goto(`${ADMIN_URL}/stores/${storeId}/online-store/themes`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await submitPastRateLimit(
      page,
      page.getByRole('button', { name: 'Sign in', exact: true }),
      '/auth/v1/login',
    );

    // Online store → Themes: the accent color, saved, then published.
    await expect(page.getByRole('heading', { level: 1, name: 'Themes' })).toBeVisible();
    // The settings are in parts; the first is open.
    await page
      .locator('summary')
      .filter({ hasText: /^Colors$/u })
      .click();
    const accent = page.getByRole('textbox', { name: 'Accent', exact: true });
    await expect(accent).toHaveValue('#1d4ed8');
    await expectAccessible(page);
    await accent.fill('#b91c1c');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Changes published', { exact: true })).toBeVisible();
    const colorAfter = await onStorefrontWithin(storefront, async () => {
      await expect(storefront.locator('html')).toHaveAttribute(
        'style',
        /--sb-color-accent:\s*#b91c1c/,
        { timeout: 500 },
      );
    });

    // Content → Menus → Main menu: an item renamed and saved; menus need no publishing.
    await page.goto(`${ADMIN_URL}/stores/${storeId}/content/menus`);
    await page.getByRole('link', { name: 'Main menu' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Main menu' })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Edit Catalog' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit item' });
    await dialog.getByLabel('Title').fill('Shop all');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Menu saved', { exact: true })).toBeVisible();
    const menuAfter = await onStorefrontWithin(storefront, async () => {
      await expect(menuLink('Shop all')).toBeAttached({ timeout: 500 });
    });

    test
      .info()
      .annotations.push(
        { type: 'color visible after (ms)', description: String(Math.round(colorAfter)) },
        { type: 'menu visible after (ms)', description: String(Math.round(menuAfter)) },
      );
    await storefront.close();
  });
});
