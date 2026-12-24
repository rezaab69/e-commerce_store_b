// P5-WP1 Verify: selecting in the editor's structure outlines the element in the preview, and
// clicking in the preview selects it in the structure. The preview is the storefront itself, in a
// frame of another origin, so this is the bridge as browsers run it.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { openEditor, showStructure } from '../support/editor.ts';

test('the structure and the preview select for each other, on every page', async ({
  page,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();
  const { structure, preview, sectionOf } = await openEditor(page, info, 'ed');
  const outline = preview.locator('[data-sb-outline="selected"]');
  await expect(outline).toBeHidden();

  // From the structure to the preview: the outline lies on the section, which is in view.
  await showStructure(page, true);
  await structure.getByRole('button', { name: 'Footer', exact: true }).click();
  await expect(outline).toBeVisible();
  const footer = sectionOf('group.footer', 'footer');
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
  const header = sectionOf('group.header', 'header');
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
  await expect(page.getByRole('combobox', { name: 'Template' })).toHaveText('Collection list', {
    timeout: 60_000,
  });
  await showStructure(page, true);
  await expect(structure.locator('[aria-current="true"]')).toHaveText('Header');
  await expect(outline).toBeVisible();
});
