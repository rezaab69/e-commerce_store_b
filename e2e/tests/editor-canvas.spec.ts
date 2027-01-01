// P5-WP11 Verify: elements are edited where they stand. What only browsers show is here: the canvas
// over a frame of another origin, texts written in place, and an element's own look on screens of
// two widths, for shoppers too.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { openEditor, showInspector, showStructure } from '../support/editor.ts';
import { storeUrl } from '../support/urls.ts';

test('an element is written, sized and styled on the page itself', async ({
  page,
  browser,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(300_000);
  const { structure, inspector, sectionOf, handle } = await openEditor(page, info, 'cv');
  const home = structure.getByRole('region', { name: 'Home page' });
  const hero = sectionOf('index', 'hero');
  const heading = hero.getByRole('heading');

  // A text is written where it stands.
  await showStructure(page, true);
  await home.getByRole('button', { name: 'Image banner', exact: true }).click();
  await showStructure(page, false);
  await heading.dblclick();
  await expect(heading).toHaveAttribute('contenteditable', /.*/);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Light for long evenings');
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('Light for long evenings');

  // The least height, by the handle's keys: seen at once, before anything is saved.
  await page.getByRole('button', { name: 'Desktop' }).first().click();
  const height = page.getByRole('slider', { name: 'Least height' });
  await height.focus();
  const before = (await hero.boundingBox())?.height ?? 0;
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('Shift+ArrowDown');
  await expect
    .poll(async () => (await hero.boundingBox())?.height ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(before);

  // Its headings, smaller on phones only.
  await page.getByRole('button', { name: 'Mobile' }).first().click();
  await showInspector(page, true);
  await inspector.getByRole('button', { name: 'Style', exact: true }).click();
  await inspector.getByRole('combobox', { name: 'Part' }).click();
  await page.getByRole('option', { name: 'Headings' }).click();
  const size = inspector.getByLabel('Text size', { exact: true });
  if (!(await size.isVisible()))
    await inspector.locator('summary', { hasText: 'Typography' }).click();
  await size.fill('19');
  const sizeOf = () => heading.evaluate((element) => getComputedStyle(element).fontSize);
  await expect.poll(sizeOf, { timeout: 10_000 }).toBe('19px');
  await expectAccessible(page, 'iframe');
  await showInspector(page, false);
  await page.getByRole('button', { name: 'Desktop' }).first().click();
  await expect.poll(sizeOf, { timeout: 10_000 }).not.toBe('19px');

  // Kept for other pages, and put on this one a second time from the library.
  await showStructure(page, true);
  await home.getByRole('button', { name: 'Actions for Image banner' }).click();
  await page.getByRole('menuitem', { name: 'Save for later…' }).click();
  const save = page.getByRole('dialog', { name: 'Save for later' });
  await save.getByRole('textbox').fill('Evening banner');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved to the section library', { exact: true })).toBeVisible();
  await home.getByRole('button', { name: 'Add section to Home page' }).click();
  await page.getByRole('menuitem', { name: 'Browse the library…' }).click();
  const library = page.getByRole('dialog', { name: 'Section library' });
  await library.getByRole('searchbox', { name: 'Search sections' }).fill('Evening');
  await expectAccessible(page, 'iframe');
  await library
    .getByRole('button', { name: /Evening banner/ })
    .first()
    .click();
  await expect(hero).toHaveCount(2, { timeout: 30_000 });

  // Shoppers see both once they are published, and the text that was written.
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 30_000 });
  await showStructure(page, false);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Publish your changes?' });
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Changes published', { exact: true })).toBeVisible();
  const shopper = await browser.newPage();
  await expect(async () => {
    await shopper.goto(storeUrl(handle));
    const banners = shopper.locator('[data-sb-section-type="hero"]');
    await expect(banners).toHaveCount(2, { timeout: 1_000 });
    await expect(banners.first().getByRole('heading')).toHaveText('Light for long evenings', {
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
  // The size that is for phones, on a phone and nowhere else.
  const shown = shopper.locator('[data-sb-section-type="hero"]').first().getByRole('heading');
  const shownSize = () => shown.evaluate((element) => getComputedStyle(element).fontSize);
  await shopper.setViewportSize({ width: 390, height: 800 });
  await expect.poll(shownSize).toBe('19px');
  await shopper.setViewportSize({ width: 1_280, height: 800 });
  await expect.poll(shownSize).not.toBe('19px');
  await shopper.close();
});

test('sections are dragged on the page, and copied to another page with the keys', async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const { structure, preview, sectionOf } = await openEditor(page, info, 'cw');
  const home = structure.getByRole('region', { name: 'Home page' });
  const rows = home.locator('ul button[aria-keyshortcuts]');
  await showStructure(page, true);
  await home.getByRole('button', { name: 'Rich text', exact: true }).click();

  // A finger moves sections with the toolbar's buttons or the menu.
  if (info.project.name === 'desktop') {
    await expect(sectionOf('index', 'rich-text')).toBeInViewport();
    const grip = await page.getByTitle('Drag to move').boundingBox();
    const frame = await page.locator('iframe[title="Preview of the store"]').boundingBox();
    if (grip === null || frame === null) throw new Error('Nothing to drag');
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    // At the top edge the page scrolls by itself, until the first section can be reached.
    const middle = frame.x + frame.width / 2;
    await expect(async () => {
      await page.mouse.move(middle, frame.y + 6, { steps: 3 });
      await page.mouse.move(middle + 4, frame.y + 8, { steps: 3 });
      await expect(sectionOf('group.header', 'header')).toBeInViewport({ timeout: 250 });
    }).toPass({ timeout: 20_000 });
    const hero = await sectionOf('index', 'hero').boundingBox();
    if (hero === null) throw new Error('No banner');
    await page.mouse.move(middle, hero.y + 12, { steps: 4 });
    await expect(preview.locator('[data-sb-outline="drop"]')).toBeVisible();
    await page.mouse.up();
    await expect(rows.first()).toHaveText('Rich text');
    await expect(preview.locator('[data-sb-outline="drop"]')).toBeHidden();
  }

  await showStructure(page, true);
  await home.getByRole('button', { name: 'Rich text', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+c');
  await showStructure(page, false);
  await page.getByRole('combobox', { name: 'Template' }).click();
  await page.getByRole('option', { name: 'Cart', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Template' })).toHaveText('Cart', {
    timeout: 60_000,
  });
  await showStructure(page, true);
  const cart = structure.getByRole('region', { name: 'Cart' });
  await cart.getByRole('button', { name: 'Cart', exact: true }).click();
  await showStructure(page, true);
  await cart.getByRole('button', { name: 'Cart', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cart.getByRole('button', { name: 'Rich text', exact: true })).toBeVisible();
  // It has no text yet, so there is nothing of it to see.
  await expect(sectionOf('cart', 'rich-text')).toHaveCount(1, { timeout: 30_000 });

  // Taken back with one press, as any other change.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cart.getByRole('button', { name: 'Rich text', exact: true })).toHaveCount(0);
});
