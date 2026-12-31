import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { createStore, createVariantProduct, signedUpMerchant } from '../support/merchant.ts';
import { playgroundUrl, storeUrl, THEME_TEMPLATES, THEMES } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** English left to right, and the right-to-left pseudo-locale with its longer text (I18N-002). */
const DIRECTIONS = [
  { locale: 'en', dir: 'ltr' },
  { locale: 'ar-XB', dir: 'rtl' },
] as const;

/** A playground page rendered whole: its language, its direction, and no section that failed. */
async function expectRendered(page: Page, dir: 'ltr' | 'rtl'): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await expect(page.locator('main#main-content')).toBeAttached();
  await expect(page.locator('[data-sb-section-type="header"]')).toHaveCount(1);
  await expect(page.locator('[data-sb-section-type="footer"]')).toHaveCount(1);
  await expect(page.locator('[data-sb-section-error]')).toHaveCount(0);
  // The sample cart arrives in the browser.
  await expect(page.locator('.cart[aria-busy="true"]')).toHaveCount(0);
}

// P3-WP5 Verify: the reference theme passes axe on every template, left to right and right to
// left, through the playground's sample store (storefront §14 Testing).
test.describe('reference theme', () => {
  // Development servers compile each route on first use, and axe reads long pages.
  test.slow();

  for (const { locale, dir } of DIRECTIONS) {
    test(`every template passes axe, ${dir}`, async ({ page }) => {
      for (const key of THEME_TEMPLATES) {
        const response = await page.goto(playgroundUrl({ locale, view: `templates/${key}` }));
        expect(response?.status(), key).toBe(200);
        await expectRendered(page, dir);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expectAccessible(page);
      }
    });

    test(`every section and preset passes axe in both style presets, ${dir}`, async ({ page }) => {
      for (const style of ['default', 'midnight']) {
        for (const empty of [false, true]) {
          await page.goto(playgroundUrl({ locale, style, empty }));
          await expectRendered(page, dir);
          await expectAccessible(page);
        }
      }
    });
  }

  for (const { slug } of THEMES) {
    test(`the header stays on the screen, its menu within it: ${slug}`, async ({ page }) => {
      await page.goto(playgroundUrl({ theme: slug, view: 'templates/index' }));
      const header = page.locator('header.header');
      // The link past the header is out of sight until a key press reaches it.
      const skip = page.locator('.skip-link');
      await expect(skip).not.toBeInViewport();
      await skip.focus();
      await expect(skip).toBeInViewport({ ratio: 1 });
      await skip.blur();
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
      await expect(header).toBeInViewport({ ratio: 1 });

      // The narrow menu, on a low screen: what does not fit is scrolled to inside it.
      await page.setViewportSize({ width: 390, height: 500 });
      await header.getByLabel('Menu', { exact: true }).first().click();
      const menu = header.getByRole('navigation', { name: 'Menu', exact: true });
      await expect(menu).toBeVisible();
      await expect(menu).toBeInViewport({ ratio: 1 });
    });
  }

  test('the playground is not a store page', async ({ page }) => {
    for (const url of [
      playgroundUrl({ locale: 'xx-nope' }),
      playgroundUrl({ style: 'no-such-preset' }),
      playgroundUrl({ view: 'templates/group.header' }),
      storeUrl('no-such-store', '/playground/base/en/default'),
    ]) {
      expect((await page.goto(url))?.status(), url).toBe(404);
    }
  });
});

// The product template on a provisioned store: the API's availability, the variant in the address.
test.describe.serial('product page', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  let handle = '';
  let product = { handle: '', variants: {} as Readonly<Record<string, string>> };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`theme-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Lantern Loft',
      handle: `thm-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    product = await createVariantProduct(merchant, store.id, 'Paper lantern');
    handle = store.handle;
  });

  test('picks a variant, keeps it in the address, and shows what is sold out', async ({ page }) => {
    await page.goto(storeUrl(handle, `/products/${product.handle}`));

    await expect(page.getByRole('heading', { level: 1, name: 'Paper lantern' })).toBeVisible();
    const size = page.getByRole('group', { name: 'Size' });
    const color = page.getByRole('group', { name: 'Color' });
    // The first variant for sale.
    await expect(size.getByRole('radio', { name: 'S', exact: true })).toBeChecked();
    await expect(color.getByRole('radio', { name: 'Red', exact: true })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Add to cart' })).toBeEnabled();
    await expectAccessible(page);

    await color.getByRole('radio', { name: 'Blue', exact: true }).check();
    await expect(page).toHaveURL(new RegExp(`[?&]variant=${product.variants['S / Blue'] ?? ''}`));

    // L / Blue is tracked with no stock: with Blue chosen, L says so, and it cannot be added.
    await size.getByRole('radio', { name: 'L Sold out' }).check();
    await expect(color.getByRole('radio', { name: 'Blue Sold out' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Sold out' })).toBeDisabled();
    await expect(page).toHaveURL(new RegExp(`[?&]variant=${product.variants['L / Blue'] ?? ''}`));

    // The address chooses the variant when the page opens.
    await page.goto(
      storeUrl(handle, `/products/${product.handle}?variant=${product.variants['M / Blue'] ?? ''}`),
    );
    await expect(size.getByRole('radio', { name: 'M', exact: true })).toBeChecked();
    await expect(color.getByRole('radio', { name: 'Blue', exact: true })).toBeChecked();
    // M / Red is not offered: with M chosen, Red cannot be picked.
    await expect(color.getByRole('radio', { name: /^Red\b/ })).toBeDisabled();
  });

  test('the home, collection list and search pages render whole, and pass axe', async ({
    page,
  }) => {
    for (const path of ['/', '/collections', '/search?q=lantern']) {
      const response = await page.goto(storeUrl(handle, path));
      expect(response?.status(), path).toBe(200);
      await expect(page.locator('[data-sb-section-error]')).toHaveCount(0);
      await expectAccessible(page);
    }
  });
});
