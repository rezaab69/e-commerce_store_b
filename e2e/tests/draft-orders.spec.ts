// P6-WP7 Verify: staff put an order together with a product, an item of their own and a price they
// agreed on; the customer opens the link, pays there, and the draft is an order. What the API guards
// is apps/api/src/order-operations.int.test.ts.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  createProduct,
  createStore,
  openForBusiness,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
/** A development server compiles a page on its first use. */
const FIRST = { timeout: 30_000 };

test('a draft order is paid through its link and becomes an order', async ({
  page,
  context,
  browser,
}, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`drafts-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `drafts-${project}-${RUN}`,
    defaultLocale: 'en',
    countryCode: 'IR',
    currencyCode: 'IRR',
  });
  await openForBusiness(merchant, store.id);
  await createProduct(merchant, store.id, {
    vendor: 'Kiln',
    productType: 'Lantern',
    tags: [],
    title: 'Paper lantern',
    price: 400_000_00,
  });
  const [name = '', ...value] = merchant.cookie.split('=');
  await context.addCookies([
    {
      name,
      value: value.join('='),
      domain: new URL(ADMIN_URL).hostname,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);

  await page.goto(`${ADMIN_URL}/stores/${store.id}/orders/drafts/new`);
  await page.getByRole('button', { name: 'Add product' }).click(FIRST);
  const products = page.getByRole('dialog', { name: 'Add product' });
  await products.getByRole('radio', { name: /Paper lantern/ }).check();
  await products.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Quantity').first().fill('2');
  await page
    .getByLabel(/^Price of one/)
    .first()
    .fill('300000');
  await page.getByRole('button', { name: 'Add your own item' }).click();
  await page.getByLabel('Item', { exact: true }).fill('Engraving');
  await page
    .getByLabel(/^Price of one/)
    .nth(1)
    .fill('50000');
  await page.getByLabel('Email').fill('ada@example.test');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save' }).click();
  const link = page.getByLabel('Payment link');
  await expect(link).toBeVisible(FIRST);
  await expect(page.getByRole('region', { name: 'Total' })).toContainText('650,000');
  await expectAccessible(page);

  // Somebody else's browser, which has never seen the store.
  const customer = await browser.newContext();
  const shop = await customer.newPage();
  await shop.goto(await link.inputValue());
  await expect(shop.getByText('Lantern Loft put this order together for you.')).toBeAttached(FIRST);
  await expect(shop.getByLabel('Discount code')).toHaveCount(0);
  await expect(shop.getByLabel('Email', { exact: true })).toHaveValue('ada@example.test');
  await shop.getByLabel('Last name').first().fill('Lovelace');
  await shop.getByLabel('City').first().fill('Tehran');
  await shop.getByLabel('Address', { exact: true }).first().fill('12 Valiasr Street');
  await expectAccessible(shop);
  await shop.getByRole('button', { name: 'Continue to shipping' }).click();
  await shop.getByRole('button', { name: 'Continue to payment' }).click();
  await shop.getByRole('radio', { name: /Cash on delivery/ }).check();
  await shop.getByRole('button', { name: /^Place order/ }).click();
  const heading = shop.getByRole('heading', { name: /^Order #/ });
  await expect(heading).toBeVisible(FIRST);
  await expect(shop.getByText('Engraving').first()).toBeAttached();
  const order = ((await heading.textContent()) ?? '').replace('Order ', '');
  await customer.close();

  await page.reload();
  await expect(page.getByText(`This draft became order ${order}.`)).toBeVisible(FIRST);
  await page.getByRole('link', { name: 'View the order' }).click();
  await expect(page.getByRole('heading', { name: `Order ${order}` })).toBeVisible(FIRST);
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByRole('list', { name: 'Status of the order' })).toContainText('Paid');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Invoice' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});
