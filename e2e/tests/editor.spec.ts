// P5-WP1 Verify: selecting in the editor's structure outlines the element in the preview, and
// clicking in the preview selects it in the structure. The preview is the storefront itself, in a
// frame of another origin, so this is the bridge as browsers run it.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

const PASSWORD = 'lamps and candles 2026';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Opens the structure where the screen is too narrow to show it beside the preview. */
async function showStructure(page: Page, shown: boolean): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Structure', exact: true });
  if (!(await toggle.isVisible())) return;
  if ((await toggle.getAttribute('aria-expanded')) !== String(shown)) await toggle.click();
}

test('the structure and the preview select for each other, on every page', async ({
  page,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();
  const project = info.project.name;
  const email = `editor-${project}-${RUN}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Candle Corner',
    handle: `ed-${project}-${RUN}`,
    defaultLocale: 'en',
  });

  await page.goto(`${ADMIN_URL}/stores/${store.id}/online-store/themes`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(page, page.getByRole('button', { name: 'Sign in' }), '/auth/v1/login');
  await page.getByRole('link', { name: 'Customize' }).click();

  const structure = page.getByRole('navigation', { name: 'Structure' });
  const preview = page.frameLocator('iframe[title="Preview of the store"]');
  const outline = preview.locator('[data-sb-outline="selected"]');
  const elementOf = (template: string, type: string) =>
    preview.locator(`[data-sb-template="${template}"][data-sb-section-type="${type}"]`);
  await expect(preview.locator('main')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Loading the preview…')).toBeHidden({ timeout: 30_000 });
  await expect(outline).toBeHidden();

  // From the structure to the preview: the outline lies on the section, which is in view.
  await showStructure(page, true);
  await structure.getByRole('button', { name: 'Footer', exact: true }).click();
  await expect(outline).toBeVisible();
  const footer = elementOf('group.footer', 'footer');
  await expect(footer).toBeInViewport();
  await expect(async () => {
    const [around, element] = [await outline.boundingBox(), await footer.boundingBox()];
    if (around === null || element === null) throw new Error('Not on the page');
    expect(Math.abs(around.y - element.y)).toBeLessThan(2);
    expect(Math.abs(around.height - element.height)).toBeLessThan(2);
  }).toPass({ timeout: 5_000 });
  await expectAccessible(page);

  // From the preview to the structure. The first click selects and does nothing else.
  await showStructure(page, false);
  const header = elementOf('group.header', 'header');
  await header.getByRole('link', { name: 'Candle Corner' }).click();
  await showStructure(page, true);
  await expect(structure.locator('[aria-current="true"]')).toHaveText('Header');

  // Rendered again from the server, the selection stays.
  await page.getByRole('button', { name: 'Refresh the preview' }).click();
  await expect(outline).toBeVisible();

  // To another page, by its link: the structure follows, and what both pages show stays selected.
  await showStructure(page, false);
  await page.getByRole('button', { name: 'Desktop' }).click();
  await header.getByRole('link', { name: 'Catalog' }).first().click();
  await expect(page.getByText('Page: Home page')).toBeHidden({ timeout: 60_000 });
  await showStructure(page, true);
  await expect(structure.locator('[aria-current="true"]')).toHaveText('Header');
  await expect(outline).toBeVisible();
});
