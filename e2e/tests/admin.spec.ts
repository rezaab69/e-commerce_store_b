import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { ADMIN_URL } from '../support/urls.ts';

async function switchLocale(page: Page, option: RegExp): Promise<void> {
  await page.getByRole('combobox', { name: 'Language' }).click();
  await page.getByRole('option', { name: option }).click();
}

async function horizontalOverflow(page: Page): Promise<number> {
  // The element is as wide as the page's content may be: the place kept for the scroll bar is not in it.
  return page.evaluate(() => {
    const { scrollWidth } = document.documentElement;
    return scrollWidth - document.documentElement.getBoundingClientRect().width;
  });
}

// The signed-in screens are covered by the journeys (journeys.spec.ts).
test.describe('admin', () => {
  test('sends a visitor to sign in, and back to where they were going', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/stores/new`);

    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/stores/new');
    await expectAccessible(page);
  });

  test('shows a not-found page for an unknown address', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/nowhere`);

    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expectAccessible(page);
  });

  test('renders right to left in a right-to-left locale', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/sign-in`);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

    await switchLocale(page, /Pseudo-Bidi/);

    const html = page.locator('html');
    await expect(html).toHaveAttribute('dir', 'rtl');
    await expect(html).toHaveAttribute('lang', 'ar-XB');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      // The pseudo-locale overrides the direction word by word (`@sb/i18n`, pseudo.ts).
      '‮Sign‬ ‮in‬',
    );
    expect(await horizontalOverflow(page)).toBe(0);
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath('admin-rtl.png'), fullPage: true });
  });

  test('keeps its layout with 40% longer text', async ({ page }) => {
    await page.goto(`${ADMIN_URL}/sign-up`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await switchLocale(page, /Pseudo-Accents/);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^\[Ç.+~+\]$/);
    expect(await horizontalOverflow(page)).toBe(0);
    await expectAccessible(page);
  });
});
