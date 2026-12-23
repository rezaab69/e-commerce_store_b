// P4-WP11 Verify: a merchant writes the store's policies from the starter templates, and shoppers
// find them in the footer, at their own address and under the checkout, without losing what they
// typed there. The admin says that payments are in test mode.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  createProduct,
  createStore,
  openForBusiness,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL, STOREFRONT_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
const FIRST = { timeout: 30_000 };

test('policies go from a template to the footer and the checkout', async ({
  page,
  context,
}, info) => {
  // Many pages in one journey, each compiled by a development server on its first use.
  test.setTimeout(240_000);
  const handle = `policies-${info.project.name}-${RUN}`;
  const merchant = await signedUpMerchant(`${handle}@example.test`);
  const store = await createStore(merchant, {
    name: 'Fig & Fern',
    handle,
    defaultLocale: 'en',
    countryCode: 'IR',
    currencyCode: 'IRR',
  });
  await openForBusiness(merchant, store.id);
  const product = await createProduct(merchant, store.id, {
    title: 'Fern pot',
    vendor: 'Kiln',
    productType: 'Pot',
    tags: [],
    price: 400_000_00,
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

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/policies`);
  await expect(page.getByText('Test payments', { exact: true })).toBeVisible(FIRST);
  await expect(page.getByText('Not written')).toHaveCount(4);
  await expectAccessible(page);
  for (const policy of ['Refund policy', 'Terms of service']) {
    await page.getByRole('link', { name: policy }).click();
    await page.getByRole('button', { name: 'Use the starter template' }).click();
    await expect(page.getByText(/There is still text in square brackets/)).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Policy saved', { exact: true }).first()).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Policies' }).click();
  }
  await expect(page.getByText('Not written')).toHaveCount(2);

  // The caches drop the store's pages in a moment.
  const footer = page.getByRole('navigation', { name: 'Policies' });
  await expect(async () => {
    await page.goto(storeUrl(handle, '/'));
    await expect(footer.getByRole('link')).toHaveText(['Refund policy', 'Terms of service'], {
      timeout: 1_000,
    });
  }).toPass({ timeout: 60_000 });
  await footer.getByRole('link', { name: 'Refund policy' }).click();
  await expect(page.getByRole('heading', { name: 'Refund policy', level: 1 })).toBeVisible(FIRST);
  await expect(page.getByText('Write to Fig & Fern at')).toBeVisible();
  await expect(page).toHaveTitle('Refund policy – Fig & Fern');
  await expectAccessible(page);
  // Only the browser finds the store's host by itself.
  const { host } = new URL(storeUrl(handle));
  const get = (path: string) => page.request.get(`${STOREFRONT_URL}${path}`, { headers: { host } });
  const map = await get('/sitemap/pages.xml');
  expect(await map.text()).toContain(storeUrl(handle, '/policies/terms'));
  expect((await get('/policies/privacy')).status()).toBe(404);

  await page.goto(storeUrl(handle, `/products/${product.handle}`));
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('.cart-line')).toBeVisible(FIRST);
  await page.goto(storeUrl(handle, '/checkout'));
  await page.getByLabel('Email', { exact: true }).fill('ada@example.test');
  const opened = page.waitForEvent('popup');
  await footer.getByRole('link', { name: /^Terms of service/ }).click();
  const terms = await opened;
  await expect(terms.getByRole('heading', { name: 'Terms of service', level: 1 })).toBeVisible(
    FIRST,
  );
  await terms.close();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('ada@example.test');
  await expectAccessible(page);
});
