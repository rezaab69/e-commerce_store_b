// P4-WP8 Verify: a merchant finds the order a guest placed, tags it, notes a call, takes its payment
// and cancels another, whose shopper then sees it as cancelled. What the API guards (stock, totals,
// races) is apps/api/src/modules/orders/orders.int.test.ts.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  type CreatedProduct,
  createProduct,
  createStore,
  limitStock,
  openForBusiness,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
/** A development server compiles a page on its first use. */
const FIRST = { timeout: 30_000 };

/** Buys one lantern on delivery, as a guest; answers the order's number and page. */
async function buy(page: Page, handle: string, product: CreatedProduct, email: string) {
  await page.goto(storeUrl(handle, `/products/${product.handle}`));
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.locator('.cart-line')).toBeVisible(FIRST);
  await page.goto(storeUrl(handle, '/checkout'));
  await page.getByLabel('Email', { exact: true }).fill(email, FIRST);
  await page.getByLabel('Last name').first().fill('Lovelace');
  await page.getByLabel('City').first().fill('Tehran');
  await page.getByLabel('Address', { exact: true }).first().fill('12 Valiasr Street');
  await page.getByRole('button', { name: 'Continue to shipping' }).click();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('radio', { name: /Cash on delivery/ }).check();
  await page.getByRole('button', { name: /^Place order/ }).click();
  const heading = page.getByRole('heading', { name: /^Order #/ });
  await expect(heading).toBeVisible(FIRST);
  return { name: ((await heading.textContent()) ?? '').replace('Order ', ''), url: page.url() };
}

test('finds an order, works with it, takes its payment, and cancels another', async ({
  page,
  context,
}, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`orders-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `orders-${project}-${RUN}`,
    defaultLocale: 'en',
    countryCode: 'IR',
    currencyCode: 'IRR',
  });
  await openForBusiness(merchant, store.id);
  const lantern = await createProduct(merchant, store.id, {
    vendor: 'Kiln',
    productType: 'Lantern',
    tags: [],
    title: 'Paper lantern',
    price: 400_000_00,
  });
  await limitStock(merchant, store.id, lantern, 2);
  const first = await buy(page, store.handle, lantern, 'ada@example.test');
  const second = await buy(page, store.handle, lantern, 'grace@example.test');
  // Both are sold: there is nothing left to buy.
  const soldOut = page.getByRole('button', { name: 'Sold out' });
  await page.goto(storeUrl(store.handle, `/products/${lantern.handle}`));
  // The cached page learns of it by the event of the change.
  await expect(async () => {
    await page.reload();
    await expect(soldOut).toBeVisible({ timeout: 1_000 });
  }).toPass(FIRST);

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
  await page.goto(`${ADMIN_URL}/stores/${store.id}/orders`);
  const table = page.getByRole('table', { name: 'Orders' });
  await expect(table.getByRole('link', { name: second.name })).toBeVisible(FIRST);
  await expectAccessible(page);
  await page.getByLabel('Search orders').fill('ada@');
  await expect(table.getByRole('link', { name: second.name })).toHaveCount(0);
  await table.getByRole('link', { name: first.name }).click();

  await expect(page.getByRole('heading', { name: `Order ${first.name}` })).toBeVisible(FIRST);
  await expect(page.getByText('The order was placed')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Tags of this order').fill('gift, fragile');
  await page.getByRole('button', { name: 'Save tags' }).click();
  await expect(page.getByText('Tags added: gift and fragile.')).toBeVisible();
  await page.getByLabel('Add a note').fill('Call before noon');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByRole('list', { name: 'Timeline' })).toContainText('Call before noon');
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  const asking = page.getByRole('alertdialog');
  await expect(asking).toContainText('490,000');
  await expectAccessible(page);
  await asking.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByText('Recorded by staff')).toBeVisible();

  await page.goto(`${ADMIN_URL}/stores/${store.id}/orders?q=grace`);
  await table.getByRole('link', { name: second.name }).click();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog', { name: `Cancel order ${second.name}?` });
  await dialog.getByLabel('Note', { exact: true }).fill('Wrong address');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText(/^Cancelled, items returned to stock/)).toBeVisible();

  await page.goto(second.url);
  await expect(page.getByText('This order was cancelled.')).toBeVisible(FIRST);
  await expect(page.getByText('Wrong address')).toHaveCount(0);
  await expectAccessible(page);
  await page.goto(first.url);
  await expect(page.getByText('Paid', { exact: false }).first()).toBeVisible();
});
