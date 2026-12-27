// P5-WP2 Verify: a home page is built from an empty template using only the keyboard
// (NFR-A11Y-02). Then the pointer's ways: dragging, and switching templates.
import { expect, type FrameLocator, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { openEditor, showStructure } from '../support/editor.ts';

/** Presses Tab, or Shift and Tab, until the control of this name has focus. */
async function tabTo(page: Page, name: string, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  const wanted = page.getByRole('button', { name, exact: true });
  for (let presses = 0; presses < 80; presses += 1) {
    if (await wanted.evaluateAll((all) => all.includes(document.activeElement as HTMLElement))) {
      return;
    }
    await page.keyboard.press(key);
  }
  throw new Error(`Tab does not reach "${name}"`);
}

/**
 * Chooses an item of the menu a key opened, with the arrow key. The menu moves focus a moment after
 * a key, so each item has it before the next key; pressed sooner, the arrow would go past the item.
 */
async function chooseItem(page: Page, name: string): Promise<void> {
  const item = page.getByRole('menuitem', { name });
  await expect(item).toBeVisible();
  const items = page.getByRole('menuitem');
  const position = await item.evaluate((element) =>
    [...(element.closest('[role="menu"]')?.querySelectorAll('[role="menuitem"]') ?? [])].indexOf(
      element,
    ),
  );
  await expect(items.first()).toBeFocused();
  for (let next = 1; next <= position; next += 1) {
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(next)).toBeFocused();
  }
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
}

/** The sections of the home page in the preview, in the order the store renders them. */
function sectionTypes(preview: FrameLocator): Promise<(string | undefined)[]> {
  return preview
    .locator('[data-sb-template="index"][data-sb-section-id]')
    .evaluateAll((all) => all.map((element) => (element as HTMLElement).dataset.sbSectionType));
}

test('a home page is built from an empty template using only the keyboard', async ({
  page,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use;
  // and every control is reached with Tab.
  test.setTimeout(240_000);
  const { structure, preview, sectionOf } = await openEditor(page, info, 'kb');
  const home = structure.getByRole('region', { name: 'Home page' });
  const rows = home.locator('button[aria-keyshortcuts]');
  const said = structure.getByRole('status');
  // From here on, no pointer.
  const toggle = page.getByRole('button', { name: 'Structure', exact: true });
  if (await toggle.isVisible()) {
    await tabTo(page, 'Structure');
    await page.keyboard.press('Enter');
  }

  // Empties the page; focus goes to what is left each time, and to "Add section" in the end.
  await expect(rows.first()).toBeVisible();
  while ((await rows.count()) > 0) {
    const count = await rows.count();
    const name = (await rows.first().textContent()) ?? '';
    await tabTo(page, `Actions for ${name}`, 'Tab');
    await page.keyboard.press('Enter');
    await chooseItem(page, 'Remove');
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await tabTo(page, 'Remove');
    await page.keyboard.press('Enter');
    await expect(said).toHaveText(`${name} removed`);
    expect(await rows.count()).toBeLessThan(count);
    if ((await rows.count()) > 0) await tabTo(page, 'Add section to Header', 'Shift+Tab');
  }
  await expect(home.getByText('No sections')).toBeVisible();
  await expect(preview.locator('[data-sb-template="index"][data-sb-section-id]')).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect(home.getByRole('button', { name: 'Add section to Home page' })).toBeFocused();

  // Builds it: three sections, a block, the order, a name, a copy and something hidden.
  await page.keyboard.press('Enter');
  await chooseItem(page, 'Rich text');
  await expect(said).toHaveText('Rich text added, 1 of 1');
  await tabTo(page, 'Add section to Home page');
  await page.keyboard.press('Enter');
  await chooseItem(page, 'Image banner');
  await expect(said).toHaveText('Image banner added, 2 of 2');
  await expect(home.getByRole('button', { name: 'Image banner', exact: true })).toBeFocused();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(said).toHaveText('Image banner moved, now 1 of 2');
  await expect(home.getByRole('button', { name: 'Image banner', exact: true })).toBeFocused();

  await tabTo(page, 'Actions for Rich text');
  await page.keyboard.press('Enter');
  await chooseItem(page, 'Rename');
  const rename = page.getByRole('dialog', { name: 'Rename Rich text' });
  // Ready to type into: a letter typed before that is lost.
  await expect(rename.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('Our story');
  await page.keyboard.press('Enter');
  await expect(said).toHaveText('Now called Our story');
  await expect(home.getByRole('button', { name: 'Our story', exact: true })).toBeFocused();

  await tabTo(page, 'Actions for Our story');
  await page.keyboard.press('Enter');
  await chooseItem(page, 'Duplicate');
  await expect(said).toHaveText('Our story duplicated, the copy is 3 of 3');
  await expect(rows.last()).toBeFocused();
  await tabTo(page, 'Actions for Our story');
  await page.keyboard.press('Enter');
  await chooseItem(page, 'Hide');
  await expect(said).toHaveText('Our story hidden');

  // The page the merchant built, as the store itself renders it.
  await expect(sectionOf('index', 'hero')).toBeVisible({ timeout: 30_000 });
  await expect(sectionOf('index', 'rich-text')).toHaveCount(1, { timeout: 30_000 });
  await expect
    .poll(() => sectionTypes(preview), { timeout: 30_000 })
    .toEqual(['hero', 'rich-text']);
  await expectAccessible(page);

  // Saved as it was made: opened again, it is the same page.
  await page.reload();
  await expect(preview.locator('main')).toBeVisible({ timeout: 60_000 });
  await showStructure(page, true);
  await expect(rows.nth(1)).toHaveText('Our story');
  await expect(rows.last()).toHaveText('Our storyHidden');
});

test('sections are dragged into order, and templates switched', async ({ page }, info) => {
  test.setTimeout(180_000);
  const { structure, preview } = await openEditor(page, info, 'dr');
  const home = structure.getByRole('region', { name: 'Home page' });
  const rows = home.locator('ul button[aria-keyshortcuts]');
  await showStructure(page, true);
  await expect(rows.first()).toBeVisible();
  const before = await rows.allTextContents();

  // A finger moves sections with the menu; dragging by touch is not what this project emulates.
  if (info.project.name === 'desktop') {
    const [last, first] = [rows.last(), rows.first()].map((row) => row.locator('xpath=..'));
    if (last === undefined || first === undefined) throw new Error('No rows');
    await last.dragTo(first, { targetPosition: { x: 20, y: 2 } });
    await expect(rows.first()).toHaveText(before.at(-1) ?? '');
    await expect(structure.getByRole('status')).toContainText(`now 1 of ${String(before.length)}`);
    await expect
      .poll(async () => (await sectionTypes(preview)).slice(0, 2), { timeout: 30_000 })
      .toEqual(['rich-text', 'hero']);
  }

  // Every template with a page to show opens in the preview, and the structure follows.
  const switcher = page.getByRole('combobox', { name: 'Template' });
  for (const [option, section] of [
    ['Search', 'Search'],
    ['Page not found', 'Page not found'],
    ['Cart', 'Cart'],
    ['Home page', 'Image banner'],
  ] as const) {
    await showStructure(page, false);
    await switcher.click();
    await page.getByRole('option', { name: option, exact: true }).click();
    await expect(switcher).toHaveText(option, { timeout: 60_000 });
    await showStructure(page, true);
    await expect(
      structure
        .getByRole('region', { name: option })
        .getByRole('button', { name: section })
        .first(),
    ).toBeVisible({ timeout: 30_000 });
  }
  // The store has no products yet: the picker says so.
  await showStructure(page, false);
  await switcher.click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose the product to show' })).toBeVisible();
});
