// P5-WP4 Verify, journey J3: a page is customized, looked at on a phone and published; an earlier
// version is restored and published, and shoppers see each. That they do within five seconds is
// measured on the built storefront (quality/publish.quality.ts). On the way, a preview link shows
// the unpublished changes until it is revoked.
import { expect, type Locator, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { openEditor, showInspector, showStructure } from '../support/editor.ts';
import { pngImage } from '../support/images.ts';
import { storeUrl } from '../support/urls.ts';

/** Development servers, which compile while the editor's own preview loads, take their time. */
const VISIBLE_WITHIN = 30_000;
const HEADING = 'Poured by hand';
const PREVIEW_ENDED = 'This preview has expired';

/** Chooses an item of a section's menu, as a merchant without a mouse for dragging does. */
async function choose(page: Page, opener: Locator, item: string): Promise<void> {
  await opener.click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Publishes what the editor shows, and answers when the platform had taken it. */
async function publish(page: Page): Promise<number> {
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Publish your changes?' });
  await expect(dialog.getByRole('list', { name: 'What changes' })).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'What changes' })).toContainText('Home page');
  await expectAccessible(page, 'iframe');
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  const message = page.locator('[data-slot="toast"]', { hasText: 'Changes published' });
  await expect(message).toBeVisible();
  const taken = performance.now();
  // Left open, it would answer for the next publish as well.
  await message.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(message).toHaveCount(0);
  return taken;
}

/**
 * Reloads the storefront page until `check` passes. What it looks for is
 * on the page or not, so it waits only briefly before the next load.
 */
async function seenByShoppers(shopper: Page, since: number, check: () => Promise<void>) {
  await expect(async () => {
    // The whole page the store answered, without waiting for its scripts.
    await shopper.reload({ waitUntil: 'domcontentloaded' });
    await check();
  }).toPass({ timeout: VISIBLE_WITHIN, intervals: [250] });
  test.info().annotations.push({
    type: 'visible after (ms)',
    description: String(Math.round(performance.now() - since)),
  });
}

test('a theme is customized, published, and an earlier version restored', async ({
  page,
  browser,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(300_000);
  const { structure, inspector, preview, sectionOf, handle } = await openEditor(page, info, 'j3');
  const home = structure.getByRole('region', { name: 'Home page' });
  const saved = page.getByText('Saved', { exact: true });
  const shopper = await browser.newPage();
  await shopper.goto(storeUrl(handle));
  const published = shopper.locator('[data-sb-section-type="image-with-text"]');
  await expect(shopper.locator('main')).toBeVisible();
  await expect(shopper.getByRole('heading', { name: HEADING })).toHaveCount(0);

  // Adds a section from the catalog, and edits its text and its image.
  await showStructure(page, true);
  await choose(
    page,
    home.getByRole('button', { name: 'Add section to Home page' }),
    'Image with text',
  );
  const row = home.getByRole('button', { name: 'Image with text', exact: true });
  await expect(row).toBeVisible();
  await showInspector(page, true);
  await inspector.getByRole('textbox', { name: 'Heading' }).fill(HEADING);
  const section = sectionOf('index', 'image-with-text');
  await expect(section.getByRole('heading', { name: HEADING })).toBeVisible({ timeout: 30_000 });
  await inspector.getByRole('button', { name: 'Choose image' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose image' });
  await picker.getByLabel('Upload images').setInputFiles({
    name: 'candle.png',
    mimeType: 'image/png',
    buffer: pngImage(640, 480, [180, 120, 60]),
  });
  await expect(picker.getByRole('list', { name: 'Uploads' }).getByText('Ready')).toBeVisible({
    timeout: 30_000,
  });
  await picker.getByRole('button', { name: 'Use image' }).click();
  await inspector.getByRole('textbox', { name: 'Alt text' }).fill('A lit candle');
  await expect(section.getByRole('img', { name: 'A lit candle' })).toBeVisible({ timeout: 30_000 });

  // Moves it up, then takes that back and makes it again.
  await showStructure(page, true);
  const rows = home.locator('ul button[aria-keyshortcuts]');
  const names = () => rows.allTextContents();
  const before = await names();
  await choose(page, home.getByRole('button', { name: 'Actions for Image with text' }), 'Move up');
  await expect.poll(names).not.toEqual(before);
  const moved = await names();
  await showStructure(page, false);
  await page.getByRole('banner').getByRole('button', { name: 'Undo' }).click();
  await showStructure(page, true);
  await expect.poll(names).toEqual(before);
  await row.focus();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(names).toEqual(moved);

  // Looks at it as on a phone.
  await showStructure(page, false);
  await page.getByRole('button', { name: 'Mobile' }).click();
  await expect(section.getByRole('heading', { name: HEADING })).toBeVisible();
  expect(await preview.locator('html').evaluate(() => window.innerWidth)).toBe(375);
  await expect(saved).toBeVisible();

  // Shows someone without an account what is not published yet, until the link is revoked.
  await choose(page, page.getByRole('button', { name: 'More actions' }), 'Share a preview');
  const share = page.getByRole('dialog', { name: 'Share a preview of' });
  await share.getByRole('button', { name: 'Create link' }).click();
  const address = await share.getByLabel('New link').inputValue();
  await expectAccessible(page, 'iframe');
  const guest = await browser.newPage();
  await guest.goto(address);
  await expect(guest.getByRole('heading', { name: HEADING })).toBeVisible();
  await shopper.reload();
  await expect(published).toHaveCount(0);
  await share.getByRole('button', { name: /^Revoke the link created/ }).click();
  await expect(page.getByText('Link revoked', { exact: true })).toBeVisible();
  await expect(async () => {
    await guest.reload();
    await expect(guest.getByRole('heading', { level: 1, name: PREVIEW_ENDED })).toBeVisible();
  }).toPass({ timeout: 15_000 });
  await guest.close();
  await share.getByRole('button', { name: 'Close' }).click();

  // Publishes it: shoppers see it.
  await seenByShoppers(shopper, await publish(page), async () => {
    await expect(published.getByRole('heading', { name: HEADING })).toBeVisible({ timeout: 500 });
    await expect(published.getByRole('img', { name: 'A lit candle' })).toBeAttached({
      timeout: 500,
    });
  });
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();

  // Restores the version before it, and publishes that.
  await choose(page, page.getByRole('button', { name: 'More actions' }), 'History');
  const history = page.getByRole('dialog', { name: 'History of' });
  await expect(history.getByRole('listitem')).toHaveCount(2);
  await expect(history.getByRole('listitem').first()).toContainText('Live now');
  await expectAccessible(page, 'iframe');
  await history
    .getByRole('button', { name: /^Restore the version of/ })
    .last()
    .click();
  await expect(page.getByText('Version restored', { exact: true })).toBeVisible();
  await expect(preview.locator('main')).toBeVisible({ timeout: 60_000 });
  await expect(section).toHaveCount(0, { timeout: 30_000 });
  await seenByShoppers(shopper, await publish(page), async () => {
    await expect(shopper.locator('main')).toBeVisible({ timeout: 500 });
    await expect(published).toHaveCount(0, { timeout: 500 });
  });
  await shopper.close();
});
