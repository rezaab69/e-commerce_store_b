// P4-WP4: a merchant sets up where the store ships and what tax it charges, and the cart says that
// the prices include it. The rates and amounts themselves are the API's matrix
// (apps/api/src/shipping-tax.int.test.ts); the checkout shows them from P4-WP7.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { createProduct, createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

async function choose(page: Page, name: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('sets up shipping and taxes; the cart says that tax is included', async ({
  page,
  context,
}, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`selling-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `selling-${project}-${RUN}`,
    defaultLocale: 'en',
  });
  const mug = await createProduct(merchant, store.id, {
    title: 'Stoneware mug',
    vendor: 'Kiln',
    productType: 'Mug',
    tags: [],
    price: 1_800,
  });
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

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/shipping`);
  // A development server compiles the admin's screen on its first use.
  await expect(page.getByText('You do not ship anywhere yet')).toBeVisible({ timeout: 30_000 });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Add zone' }).click();
  const zone = page.getByRole('dialog', { name: 'Add shipping zone' });
  await zone.getByLabel('Name', { exact: true }).fill('North America');
  await zone.getByLabel('Search countries').fill('united states');
  await zone.getByLabel('United States', { exact: true }).check();
  await zone.getByText('Regions of United States').click();
  await zone.getByLabel('California').check();
  await expectAccessible(page);
  await zone.getByRole('button', { name: 'Save zone' }).click();
  await expect(page.getByText('United States (1 region)')).toBeVisible();

  await page.getByRole('button', { name: 'Add rate to North America' }).click();
  const rate = page.getByRole('dialog', { name: 'Add rate' });
  await rate.getByLabel('Name').fill('Free standard');
  await rate.getByLabel(/^Price/).fill('0');
  await choose(page, 'Depends on', 'The value of the order');
  await rate.getByLabel(/^From order value/).fill('50');
  await expectAccessible(page);
  await rate.getByRole('button', { name: 'Save rate' }).click();
  const rates = page.getByRole('table', { name: 'Rates of North America' });
  await expect(rates.getByText(/^Orders from .*50\.00$/)).toBeVisible();
  await expect(rates.getByText('Free', { exact: true })).toBeVisible();
  await expectAccessible(page);

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/taxes`);
  await page.getByRole('button', { name: 'Add tax rate' }).click();
  const tax = page.getByRole('dialog', { name: 'Add tax rate' });
  await choose(page, 'Country', 'United States');
  await choose(page, 'Region', 'California');
  await tax.getByLabel('Name').fill('Sales tax');
  await tax.getByLabel('Rate (%)').fill('7.25');
  await expectAccessible(page);
  await tax.getByRole('button', { name: 'Save tax rate' }).click();
  await expect(
    page.getByRole('cell', { name: 'United States, California', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('cell', { name: '7.25%' })).toBeVisible();
  await page.getByLabel('Prices include tax').check();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();

  await page.goto(storeUrl(store.handle, `/products/${mug.handle}`));
  // Until the page’s script runs, the form does not name the variant (a follow-up of P4-WP2).
  await expect(page.locator('form input[name="id"]')).toBeAttached();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText(/taxes are included/i).first()).toBeVisible();
});
