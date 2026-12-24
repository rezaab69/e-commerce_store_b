// P5-WP3: what the inspector changes is seen in the preview, the storefront itself, first in the
// browser and then as the server renders it, and is there when the editor is opened again.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { openEditor, showInspector, showStructure } from '../support/editor.ts';

test('settings of sections and of the theme are changed in the preview', async ({ page }, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(180_000);
  const { structure, inspector, preview, sectionOf } = await openEditor(page, info, 'in');
  const hero = sectionOf('index', 'hero').locator('.hero');
  const heading = hero.getByRole('heading');

  await showStructure(page, true);
  await structure.getByRole('button', { name: 'Image banner', exact: true }).click();
  await showInspector(page, true);
  await inspector.getByRole('textbox', { name: 'Heading' }).fill('Candles for long evenings');
  await expect(heading).toHaveText('Candles for long evenings');
  await inspector.getByRole('combobox', { name: 'Color scheme' }).click();
  await page.getByRole('option', { name: 'Accent' }).click();
  await expect(hero).toHaveAttribute('data-scheme', 'accent');
  // Only the server renders this one.
  await inspector.getByRole('radio', { name: 'Large' }).check({ force: true });
  await expect(hero).toHaveAttribute('data-height', 'large', { timeout: 30_000 });
  await expect(heading).toHaveText('Candles for long evenings');
  await expectAccessible(page);

  await inspector.getByRole('button', { name: 'Reset to default: Color scheme' }).click();
  await expect(hero).toHaveAttribute('data-scheme', 'inverse');

  // The theme's own settings, and the warning when text would be hard to read.
  await showStructure(page, true);
  await structure.getByRole('button', { name: 'Theme settings' }).click();
  await showInspector(page, true);
  const text = inspector.getByRole('textbox', { name: 'Text', exact: true });
  await text.fill('#zzz');
  await expect(inspector.getByText('This value is not valid.')).toBeVisible();
  await text.fill('#dddddd');
  const color = () =>
    preview.locator('html').evaluate((root) => {
      return getComputedStyle(root).getPropertyValue('--sb-color-text').trim();
    });
  await expect.poll(color).toBe('#dddddd');
  await expect(inspector.getByText(/contrast with Background is 1\.3 to 1/)).toBeVisible();
  // The editor, not the preview: its text is hard to read, as the warning says.
  await expectAccessible(page, 'iframe');

  // Saved as it was made: opened again, it is the same.
  await expect(async () => {
    await page.reload();
    await expect(heading).toHaveText('Candles for long evenings', { timeout: 60_000 });
    expect(await color()).toBe('#dddddd');
  }).toPass();
  await expect(hero).toHaveAttribute('data-height', 'large');
  await expect(hero).toHaveAttribute('data-scheme', 'inverse');
});
