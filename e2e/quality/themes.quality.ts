// The quality matrix of every first-party theme (P5.8.3; storefront §14): each template passes axe
// left to right and right to left, so does every section with each of its presets in each of the
// theme's looks, no page is wider than the screen, and the pages load no more JavaScript than
// NFR-PERF-06 allows. Through the theme playground on the production build, so that development
// servers' time is not spent here.
import { gzipSync } from 'node:zlib';

import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { playgroundUrl, THEME_TEMPLATES, THEMES } from '../support/urls.ts';

const BUDGET = 170_000;

const DIRECTIONS = [
  { locale: 'en', dir: 'ltr' },
  { locale: 'ar-XB', dir: 'rtl' },
] as const;

/** The narrowest screen a store works on (NFR-COMP-03, SFR-006). */
const NARROWEST = { width: 320, height: 640 };

/** Nothing makes the page wider than the screen, so that it never scrolls sideways. */
async function expectWithinScreen(page: Page): Promise<void> {
  const usual = page.viewportSize();
  for (const size of [usual, NARROWEST]) {
    if (size === null) continue;
    await page.setViewportSize(size);
    const wider = await page.evaluate((width) => {
      const { scrollWidth } = document.documentElement;
      const past = [...document.querySelectorAll('[data-sb-section-id] *')].find(
        (element) => element.getBoundingClientRect().right > width + 1,
      );
      const section = past?.closest('[data-sb-section-id]')?.getAttribute('data-sb-section-type');
      return scrollWidth <= width ? null : { scrollWidth, section, element: past?.className };
    }, size.width);
    expect(wider, `${page.url()} at ${String(size.width)} px`).toBeNull();
  }
  if (usual !== null) await page.setViewportSize(usual);
}

async function open(page: Page, url: string, dir: 'ltr' | 'rtl'): Promise<void> {
  const response = await page.goto(url);
  expect(response?.status(), url).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await expect(page.locator('[data-sb-section-error]')).toHaveCount(0);
  await expect(page.locator('.cart[aria-busy="true"]')).toHaveCount(0);
}

for (const { slug, styles } of THEMES) {
  test.describe(slug, () => {
    test.setTimeout(180_000);

    for (const { locale, dir } of DIRECTIONS) {
      test(`every template passes axe, ${dir}`, async ({ page }) => {
        for (const key of [...THEME_TEMPLATES, 'blog', 'article', 'password']) {
          await open(page, playgroundUrl({ theme: slug, locale, view: `templates/${key}` }), dir);
          await expectWithinScreen(page);
          await expectAccessible(page);
        }
      });

      test(`every section passes axe in every look, ${dir}`, async ({ page }) => {
        for (const style of styles) {
          await open(page, playgroundUrl({ theme: slug, locale, style }), dir);
          await expectWithinScreen(page);
          await expectAccessible(page);
        }
      });
    }

    test('loads its JavaScript within the budget', async ({ page }) => {
      const sizes: Promise<number>[] = [];
      page.on('response', (response) => {
        if (response.request().resourceType() !== 'script') return;
        sizes.push(response.body().then((body) => gzipSync(body).byteLength));
      });
      for (const key of ['index', 'collection', 'product', 'cart']) {
        sizes.length = 0;
        await page.goto('about:blank');
        await page.context().clearCookies();
        await open(page, playgroundUrl({ theme: slug, view: `templates/${key}` }), 'ltr');
        await page.waitForLoadState('networkidle');
        const bytes = (await Promise.all(sizes)).reduce((sum, size) => sum + size, 0);
        test.info().annotations.push({
          type: 'weight',
          description: `${key}: ${(bytes / 1_000).toFixed(1)} KB gzip`,
        });
        expect(bytes, `${key} JavaScript, gzip bytes`).toBeLessThanOrEqual(BUDGET);
      }
    });
  });
}
