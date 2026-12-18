// P3.10.3: a keyboard-only journey through the reference theme (WCAG 2.1.1, 2.4.1, 2.4.7): skip to
// the content, the menu to a collection and a product, a variant picked with the arrow keys, the
// cart's button reached, and a search. Only keys are pressed, and every stop shows where focus is.
import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  createCollection,
  createStore,
  type CreatedProduct,
  createVariantProduct,
  signedUpMerchant,
} from '../support/merchant.ts';
import { storeUrl } from '../support/urls.ts';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Fails unless the focused element, or a box around it, draws a focus indicator. */
async function expectFocusVisible(page: Page): Promise<void> {
  const shown = await page.evaluate(() => {
    let element = document.activeElement;
    // A card or a picker's label draws the focus of the link or input inside it.
    for (let level = 0; level < 3 && element !== null && element !== document.body; level += 1) {
      const style = getComputedStyle(element);
      if (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) return true;
      element = element.parentElement;
    }
    return false;
  });
  expect(shown, 'a visible focus indicator').toBe(true);
}

/** Presses `key` until `target` has focus, as a keyboard user moves through the page. */
async function moveTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  await expect(target).toBeAttached();
  for (let presses = 0; presses < 60; presses += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) {
      await expectFocusVisible(page);
      return;
    }
  }
  throw new Error(`${key} never reached ${String(target)}`);
}

test.describe.serial('keyboard only', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  let handle = '';
  let product: CreatedProduct = { id: '', handle: '', variants: {} };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`keyboard-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Lantern Lane',
      handle: `kbd-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    product = await createVariantProduct(merchant, store.id, 'Paper lantern');
    await createCollection(merchant, store.id, 'Lanterns', [product.id]);
    handle = store.handle;
  });

  test('skips to the content from the first key press', async ({ page }) => {
    await page.goto(storeUrl(handle, '/'));

    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await expectFocusVisible(page);

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main-content$/);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(true);
  });

  test('reaches a product through the menu, picks a variant, and searches', async ({
    page,
    isMobile,
  }) => {
    await page.goto(storeUrl(handle, '/'));
    const header = page.locator('header');

    // The menu: beside the store's name on a wide screen, in a drawer on a narrow one.
    if (isMobile) {
      // The drawer's toggle and the navigation it opens share the name "Menu".
      await moveTo(page, header.locator('summary[aria-label="Menu"]'));
      await page.keyboard.press('Enter');
      await moveTo(
        page,
        header.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Catalog' }),
      );
    } else {
      await moveTo(page, header.getByRole('navigation').getByRole('link', { name: 'Catalog' }));
    }
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(storeUrl(handle, '/collections'));

    await moveTo(page, page.locator('main').getByRole('link', { name: 'Lanterns' }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Lanterns' })).toBeVisible();

    await moveTo(page, page.locator('main').getByRole('link', { name: 'Paper lantern' }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Paper lantern' })).toBeVisible();

    // A radio group takes one Tab; the arrow keys move between its values.
    const color = page.getByRole('group', { name: 'Color' });
    await moveTo(page, color.getByRole('radio', { name: 'Red', exact: true }));
    await page.keyboard.press('ArrowRight');
    await expect(color.getByRole('radio', { name: 'Blue', exact: true })).toBeChecked();
    await expect(color.getByRole('radio', { name: 'Blue', exact: true })).toBeFocused();
    await expectFocusVisible(page);
    await expect(page).toHaveURL(new RegExp(`[?&]variant=${product.variants['S / Blue'] ?? ''}`));

    const addToCart = page.getByRole('button', { name: 'Add to cart' });
    await moveTo(page, addToCart);
    await expect(addToCart).toBeEnabled();

    // Back up to the header's search, open it, and search.
    await moveTo(page, header.getByLabel('Search', { exact: true }), 'Shift+Tab');
    await page.keyboard.press('Enter');
    const field = header.getByRole('combobox', { name: 'Search the store' });
    await moveTo(page, field);
    await page.keyboard.type('lantern');
    // Escape closes the suggestions; with none open, it would clear the field.
    await expect(
      header.getByRole('listbox', { name: 'Suggestions' }).getByRole('option').first(),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(storeUrl(handle, '/search?q=lantern'));
  });
});
