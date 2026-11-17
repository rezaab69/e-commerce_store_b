import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { ADMIN_URL } from '../support/urls.ts';

async function switchLocale(page: Page, option: RegExp): Promise<void> {
  await page.getByRole('combobox', { name: 'Language and direction' }).click();
  await page.getByRole('option', { name: option }).click();
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test.describe('admin', () => {
  test('shows the API version, read through the typed client', async ({ page }) => {
    await page.goto(ADMIN_URL);

    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expect(page.getByText(/^Version \d+\.\d+\.\d+/)).toBeVisible();
    await expectAccessible(page);
  });

  test('renders right to left in a right-to-left locale', async ({ page, isMobile }) => {
    await page.goto(ADMIN_URL);
    await expect(page.getByText(/^Version /)).toBeVisible();

    await switchLocale(page, /Pseudo-Bidi/);

    const html = page.locator('html');
    await expect(html).toHaveAttribute('dir', 'rtl');
    await expect(html).toHaveAttribute('lang', 'ar-XB');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('‮Home‬');
    if (!isMobile) {
      // The navigation sits at the inline start, which is now the right-hand side.
      const navigation = await page.getByRole('navigation').boundingBox();
      const main = await page.getByRole('main').boundingBox();
      expect(navigation?.x).toBeGreaterThan(main?.x ?? Number.POSITIVE_INFINITY);
    }
    expect(await horizontalOverflow(page)).toBe(0);
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath('admin-rtl.png'), fullPage: true });
  });

  test('keeps its layout with 40% longer text', async ({ page }) => {
    await page.goto(ADMIN_URL);
    await expect(page.getByText(/^Version /)).toBeVisible();

    await switchLocale(page, /Pseudo-Accents/);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^\[Ĥöɱé~+\]$/);
    expect(await horizontalOverflow(page)).toBe(0);
    await expectAccessible(page);
  });
});
