import { expect, type Page, test } from '@playwright/test';

import { playgroundUrl, THEME_TEMPLATES } from '../support/urls.ts';

const DIRECTIONS = [
  { locale: 'en', dir: 'ltr' },
  { locale: 'ar-XB', dir: 'rtl' },
] as const;

/** Opens a playground page and waits until every streamed section is in place. */
async function open(page: Page, url: string, dir: 'ltr' | 'rtl'): Promise<void> {
  const response = await page.goto(url);
  expect(response?.status(), url).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  // React streams sections into hidden containers and moves them into place with a script.
  await expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);
  await expect(page.locator('[data-sb-section-error]')).toHaveCount(0);
  // The sample cart arrives in the browser: its count in the header, its lines on its page.
  await expect(page.locator('.cart-count')).toHaveCount(1);
  await expect(page.locator('.cart[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

for (const { locale, dir } of DIRECTIONS) {
  test.describe(dir, () => {
    for (const key of THEME_TEMPLATES) {
      test(`template ${key}`, async ({ page }) => {
        await open(page, playgroundUrl({ locale, view: `templates/${key}` }), dir);
        await expect(page).toHaveScreenshot(`template-${key}-${dir}.png`, { fullPage: true });
      });
    }

    for (const style of ['default', 'midnight']) {
      test(`every section, style ${style}`, async ({ page }) => {
        await open(page, playgroundUrl({ locale, style }), dir);
        await expect(page).toHaveScreenshot(`sections-${style}-${dir}.png`, { fullPage: true });
      });
    }
  });
}
