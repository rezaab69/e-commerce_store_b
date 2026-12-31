import { expect, type Page, test } from '@playwright/test';

import { playgroundUrl, THEME_TEMPLATES, THEMES } from '../support/urls.ts';

const DIRECTIONS = [
  { locale: 'en', dir: 'ltr' },
  { locale: 'ar-XB', dir: 'rtl' },
] as const;

/** Opens a playground page and waits until every streamed section is in place. */
async function open(page: Page, url: string, dir: 'ltr' | 'rtl'): Promise<void> {
  // A countdown shows the same time left in every run.
  await page.clock.setFixedTime('2026-12-24T12:00:00.000Z');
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
  await pictures(page);
}

/** Waits until every picture is drawn: those further down load and decode when they come near. */
async function pictures(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all(
      Array.from(document.images, async (image) => {
        image.setAttribute('loading', 'eager');
        image.setAttribute('decoding', 'sync');
        await image.decode();
      }),
    );
  });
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

// The other first-party themes (P5.8.3): the pages that differ from the base theme's, whose sections
// they share, and their own sections in their own look.
for (const { slug } of THEMES.filter((theme) => theme.slug !== 'base')) {
  for (const { locale, dir } of DIRECTIONS) {
    test.describe(`${slug}, ${dir}`, () => {
      for (const key of ['index', 'collection', 'product'] as const) {
        test(`template ${key}`, async ({ page }) => {
          await open(page, playgroundUrl({ theme: slug, locale, view: `templates/${key}` }), dir);
          await expect(page).toHaveScreenshot(`${slug}-template-${key}-${dir}.png`, {
            fullPage: true,
          });
        });
      }
    });
  }
}
