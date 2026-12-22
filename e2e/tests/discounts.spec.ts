// P4-WP5: a merchant creates a code for one product in the admin; a shopper enters it in the cart,
// is told why another one or a small order does not get it, and sees what it takes off. The rules,
// limits and concurrent claims are the API's (apps/api/src/modules/discounts); limits count from
// checkout on (P4-WP7).
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { createProduct, createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

test('creates a code for a product; a shopper applies and removes it', async ({
  page,
  context,
}, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`discounts-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `discounts-${project}-${RUN}`,
    defaultLocale: 'en',
  });
  const product = { vendor: 'Kiln', productType: 'Mug', tags: [] };
  const mug = await createProduct(merchant, store.id, {
    ...product,
    title: 'Stoneware mug',
    price: 1_800,
  });
  await createProduct(merchant, store.id, { ...product, title: 'Paper lantern', price: 2_400 });
  const [name = '', ...value] = merchant.cookie.split('=');
  await context.addCookies([
    {
      name,
      value: value.join('='),
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);

  await page.goto(`${ADMIN_URL}/stores/${store.id}/discounts`);
  // A development server compiles the admin's screen on its first use.
  await expect(page.getByText('Offer your first discount')).toBeVisible({ timeout: 30_000 });
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Create discount' }).first().click();
  await page.getByLabel('Discount code').fill('MUGS25');
  await page.getByLabel('Name shown to shoppers').fill('Mug week');
  await page.getByLabel('Percentage off').fill('25');
  await page.getByRole('combobox', { name: 'Applies to' }).click();
  await page.getByRole('option', { name: 'Chosen products' }).click();
  await page.getByRole('button', { name: 'Add products' }).click();
  const picker = page.getByRole('dialog', { name: 'Add products' });
  await picker.getByRole('checkbox', { name: /Stoneware mug/ }).check();
  await picker.getByRole('button', { name: 'Add products' }).click();
  await page.getByLabel(/^Minimum order value/).fill('30');
  await page.getByLabel('Uses in total').fill('100');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Create discount' }).click();
  await expect(page.getByText('Discount created', { exact: true })).toBeVisible();
  await expect(page.getByText('0 of 100 uses.')).toBeVisible();
  await page.getByRole('link', { name: 'Discounts' }).last().click();
  await expect(page.getByRole('row', { name: /MUGS25/ })).toContainText('25% off, 1 product');

  await page.goto(storeUrl(store.handle, `/products/${mug.handle}`));
  await page.getByRole('button', { name: 'Add to cart' }).click();
  // In the drawer, or on the cart's page when the click came before the page's script. The cart's
  // endpoints, too, are compiled on their first use.
  await expect(page.locator('.cart').getByText('Stoneware mug')).toBeVisible({ timeout: 30_000 });
  await page.goto(storeUrl(store.handle, '/cart'));
  const field = page.getByLabel('Discount code');
  const apply = page.getByRole('button', { name: 'Apply' });

  await field.fill('NOPE');
  await apply.click();
  await expect(page.getByRole('alert').filter({ hasText: 'not valid' })).toBeVisible({
    timeout: 30_000,
  });
  await expectAccessible(page);
  await field.fill('mugs25');
  await apply.click();
  await expect(page.getByText(/This code needs an order of at least .*30\.00/)).toBeVisible();

  await page.getByRole('button', { name: 'Increase quantity Stoneware mug' }).click();
  await expect(page.locator('.cart-totals')).toContainText('36.00');
  await apply.click();
  await expect(page.locator('.cart-discounts')).toContainText('Mug week');
  await expect(page.locator('.cart-totals')).toContainText('9.00');
  await expect(page.locator('.cart-totals')).toContainText('27.00');
  await expect(field).toHaveValue('');
  await expectAccessible(page);

  // Below its minimum the code stays, takes nothing off and says why.
  await page.getByRole('button', { name: 'Decrease quantity Stoneware mug' }).click();
  await expect(page.locator('.cart-discounts')).toContainText('needs an order of at least');
  await expect(page.locator('.cart-totals')).toContainText('18.00');
  await page.reload();
  await expect(page.locator('.cart-discounts')).toContainText('MUGS25');
  await page.getByRole('button', { name: 'Remove MUGS25' }).click();
  await expect(page.locator('.cart-discounts')).not.toContainText('MUGS25');
});
