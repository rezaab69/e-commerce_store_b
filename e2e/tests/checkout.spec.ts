// P4-WP7 Verify, journey J4: a guest buys on the store's own pages, by card (through the stand-in of
// the gateway's page, `pnpm --filter @sb/api test-bank`), with the bank's extra step, after a
// decline, on delivery, with a discount code, and the last unit; the shopper's return, sent three
// times at once, makes one order. What races inside the API is apps/api/src/checkout.int.test.ts.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  admin,
  createDiscountCode,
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

test.describe.serial('checkout', () => {
  test.slow();

  let handle = '';
  let storeId = '';
  let cookie = '';
  let mug: CreatedProduct = { id: '', handle: '', variants: {} };
  let last: CreatedProduct = { id: '', handle: '', variants: {} };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`checkout-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Saffron House',
      handle: `checkout-${project}-${RUN}`,
      defaultLocale: 'en',
      countryCode: 'IR',
      currencyCode: 'IRR',
    });
    handle = store.handle;
    storeId = store.id;
    cookie = merchant.cookie;
    await openForBusiness(merchant, store.id);
    await createDiscountCode(merchant, store.id, 'TEN');
    const product = { vendor: 'Kiln', productType: 'Mug', tags: [] };
    mug = await createProduct(merchant, store.id, {
      ...product,
      title: 'Stoneware mug',
      price: 400_000_00,
    });
    last = await createProduct(merchant, store.id, {
      ...product,
      title: 'The last lantern',
      price: 900_000_00,
    });
    await limitStock(merchant, store.id, last, 1);
  });

  /** From the product to the checkout, by the cart's page. */
  async function toCheckout(page: Page, product = mug): Promise<void> {
    await page.goto(storeUrl(handle, `/products/${product.handle}`));
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.locator('.cart-line')).toBeVisible(FIRST);
    await page.goto(storeUrl(handle, '/cart'));
    await page.getByRole('link', { name: 'Check out' }).click(FIRST);
    await expect(page.getByRole('heading', { name: 'Checkout', level: 1 })).toBeVisible(FIRST);
  }

  async function fillInformation(page: Page): Promise<void> {
    await page.getByLabel('Email', { exact: true }).fill('ada@example.test');
    await page.getByLabel('Last name').first().fill('Lovelace');
    await page.getByLabel('City').first().fill('Tehran');
    await page.getByLabel('Address', { exact: true }).first().fill('12 Valiasr Street');
    await page.getByRole('button', { name: 'Continue to shipping' }).click();
  }

  /** Up to the payment: 400,000 of goods, 50,000 of shipping and a tenth of the goods in tax. */
  async function toPayment(page: Page, product = mug): Promise<void> {
    await toCheckout(page, product);
    await fillInformation(page);
    await expect(page.getByRole('radio', { name: /Post/ })).toBeChecked();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(page.getByText('Choose how you want to pay.')).toBeVisible();
  }

  const place = (page: Page) => page.getByRole('button', { name: /^Place order/ });

  async function toBank(page: Page): Promise<void> {
    await page.getByRole('radio', { name: /Pay online/ }).check();
    await place(page).click();
    await expect(
      page.getByRole('heading', { name: 'Test bank' }),
      'the API was started with ZARINPAL_SANDBOX_URL, as in e2e/README.md',
    ).toBeVisible(FIRST);
  }

  async function expectOrder(page: Page): Promise<string> {
    await expect(page.getByRole('heading', { name: /^Order #/ })).toBeVisible(FIRST);
    return (await page.getByRole('heading', { level: 1 }).textContent()) ?? '';
  }

  test('by card, as a guest, from the cart to the order', async ({ page }) => {
    await toCheckout(page);
    await expectAccessible(page);
    // What is wrong is said when a field is left, and again when the form is sent.
    const email = page.getByLabel('Email', { exact: true });
    await email.fill('ada');
    await email.press('Tab');
    await expect(page.getByText('Enter an email address')).toBeVisible();
    await page.getByRole('button', { name: 'Continue to shipping' }).click();
    await expect(email).toBeFocused();
    await expect(page.getByText('Fill in this field.').first()).toBeVisible();
    await expectAccessible(page);

    // Another country has another form, and what was typed stays. The script asks for it: the button
    // for it is for a browser without one.
    await expect(page.getByRole('button', { name: /^Update the form/ })).toHaveCount(0);
    const country = page.getByLabel('Country').first();
    await country.selectOption({ label: 'United States' });
    await expect(page.getByLabel('ZIP code').first()).toBeVisible();
    await expect(country).toBeFocused();
    await expect(email).toHaveValue('ada');
    await country.selectOption({ label: 'Iran' });
    await expect(page.getByLabel('ZIP code').first()).toBeHidden();
    // A billing address of its own has its own fields.
    await expect(page.getByLabel('Last name')).toHaveCount(2);
    await expect(page.getByLabel('Last name').nth(1)).toBeHidden();
    const same = page.getByLabel('My billing address is the same as my delivery address');
    await same.uncheck();
    await expect(page.getByLabel('Last name').nth(1)).toBeVisible();
    await expectAccessible(page);
    await same.check();

    await fillInformation(page);
    await expect(page.getByRole('radio', { name: /Post/ })).toBeChecked();
    await expectAccessible(page);
    await page.getByRole('radio', { name: /Courier/ }).check();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(place(page)).toContainText('560,000');
    await page.getByRole('link', { name: 'Change: Shipping method' }).click();
    await page.getByRole('radio', { name: /Post/ }).check();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(place(page)).toContainText('490,000');
    await expectAccessible(page);

    await toBank(page);
    await page.getByRole('link', { name: 'Pay', exact: true }).click();
    await expectOrder(page);
    await expect(page.getByText('Paid', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('This is a test order')).toBeVisible();
    await expect(page.locator('.totals')).toContainText('490,000');
    await expectAccessible(page);

    // The order opens for whoever has its address; the cart is empty.
    await page.reload();
    await expectOrder(page);
    await page.goto(storeUrl(handle, '/checkout'));
    await expect(page).toHaveURL(storeUrl(handle, '/cart'));
    await expect(page.getByText('Your cart is empty.')).toBeVisible();
  });

  test('through the second gateway, beside the first (P6-WP9)', async ({ page }) => {
    const ofStore = { cookie, organizationId: '' };
    const added = await admin(ofStore, storeId, 'POST', '/payments/providers', {
      provider: 'zibal',
      mode: 'test',
      displayName: 'Zibal',
      credentials: { merchantId: 'zibal' },
      enabled: true,
    });
    await toPayment(page);
    await expect(page.getByRole('radio', { name: /Pay online/ })).toBeVisible();
    await page.getByRole('radio', { name: /Zibal/ }).check();
    await place(page).click();
    // Its page lets nobody in without a `Referer`: the store named itself on the way.
    await expect(page.getByRole('heading', { name: /^Zibal test: 490000 rials/ })).toBeVisible(
      FIRST,
    );
    await page.getByRole('link', { name: 'Decline' }).click();
    await expect(page.getByText('Choose how you want to pay.')).toBeVisible(FIRST);

    await page.getByRole('radio', { name: /Zibal/ }).check();
    await place(page).click();
    await page.getByRole('link', { name: 'Pay', exact: true }).click(FIRST);
    await expectOrder(page);
    await expect(page.getByText('Paid', { exact: false }).first()).toBeVisible();
    await admin(ofStore, storeId, 'PATCH', `/payments/providers/${String(added.id)}`, {
      enabled: false,
    });
  });

  test('with the bank’s extra step, returning three times at once: one order', async ({ page }) => {
    await toPayment(page);
    await toBank(page);
    await page.getByRole('link', { name: 'Pay with a one-time password' }).click();
    const confirm = await page.getByRole('link', { name: 'Confirm' }).getAttribute('href');
    const paid = await page.request.get(new URL(confirm ?? '', page.url()).toString(), {
      maxRedirects: 0,
    });
    const back = paid.headers().location ?? '';
    expect(back).toContain('/checkout/return?payment=');
    // From a page of the store, whose requests carry the cart's cookie.
    await page.goto(storeUrl(handle, '/search'));
    const ends = await page.evaluate(
      (url) =>
        Promise.all([url, url, url].map(async (each) => new URL((await fetch(each)).url).pathname)),
      back,
    );
    // One may have found the others at work, and waits; every order named is the same.
    const orders = ends.filter((path) => path.startsWith('/orders/'));
    expect(orders.length).toBeGreaterThan(0);
    expect(new Set(orders).size).toBe(1);
    await page.goto(storeUrl(handle, orders[0]));
    await expectOrder(page);
  });

  test('declined, then with a code and cash on delivery', async ({ page }) => {
    await toPayment(page);
    await toBank(page);
    await page.getByRole('link', { name: 'Decline' }).click();
    await expect(page.getByRole('alert')).toContainText('The payment was not completed', FIRST);
    await expectAccessible(page);

    const summary = page.locator('details.summary');
    if ((await summary.getAttribute('open')) === null) await summary.locator('summary').click();
    const code = page.getByLabel('Discount code');
    await code.fill('NOPE');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('This code is not valid.')).toBeVisible();
    await expectAccessible(page);
    await code.fill('ten');
    await page.getByRole('button', { name: 'Apply' }).click();
    // 360,000 of goods, 36,000 of tax and the shipping.
    await expect(place(page)).toContainText('446,000');

    await page.getByRole('radio', { name: /Cash on delivery/ }).check();
    await place(page).click();
    await expectOrder(page);
    await expect(page.getByText('Waiting for payment')).toBeVisible();
    await expect(page.getByText('Have the exact amount ready.')).toBeVisible();
    await expect(page.locator('.totals')).toContainText('446,000');
    await expect(page.locator('.totals')).toContainText('TEN');
    await expectAccessible(page);
  });

  test('the last unit goes to the shopper who pays first', async ({ page, browser }) => {
    await toPayment(page, last);
    const other: BrowserContext = await browser.newContext();
    const second = await other.newPage();
    await toPayment(second, last);

    await toBank(page);
    await second.getByRole('radio', { name: /Cash on delivery/ }).check();
    await place(second).click();
    await expect(second.getByRole('alert')).toContainText('can no longer be bought');
    await expect(place(second)).toBeHidden();
    await expectAccessible(second);
    await other.close();

    await page.getByRole('link', { name: 'Pay', exact: true }).click();
    await expectOrder(page);
  });

  test('without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(storeUrl(handle, `/products/${mug.handle}`));
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await page.goto(storeUrl(handle, '/checkout'));
    await page.getByLabel('Country').first().selectOption({ label: 'United States' });
    await page.getByRole('button', { name: 'Update the form for this country' }).first().click();
    await expect(page.getByLabel('ZIP code').first()).toBeVisible();
    await page.getByRole('button', { name: 'Continue to shipping' }).click();
    await expect(page.getByText('Check the fields marked below.')).toBeVisible();
    await page.getByLabel('Country').first().selectOption({ label: 'Iran' });
    await page.getByRole('button', { name: 'Update the form for this country' }).first().click();
    await fillInformation(page);
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('radio', { name: /Cash on delivery/ }).check();
    await place(page).click();
    await expectOrder(page);
    await context.close();
  });

  test('asks what the merchant decided under Settings → Checkout', async ({ page, context }) => {
    const [name = '', ...value] = cookie.split('=');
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
    await page.goto(`${ADMIN_URL}/stores/${storeId}/settings/checkout`);
    await page.getByRole('combobox', { name: 'Phone number' }).click(FIRST);
    await page.getByRole('option', { name: 'Required' }).click();
    await page.getByLabel('Let shoppers leave a note').check();
    await page.getByLabel('Ask shoppers to accept your terms').check();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();

    // The storefront learns of it by the event of the change.
    await toCheckout(page);
    await expect(async () => {
      await page.reload();
      await expect(page.getByLabel('Phone', { exact: true })).toBeVisible({ timeout: 1_000 });
    }).toPass(FIRST);
    await page.getByLabel('Phone', { exact: true }).fill('021 123 4567');
    await page.getByLabel(/^Note for the store/).fill('Ring twice');
    await fillInformation(page);
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('radio', { name: /Cash on delivery/ }).check();
    await page.getByLabel('I accept the terms and conditions of Saffron House.').check();
    await expectAccessible(page);
    await place(page).click();
    await expectOrder(page);
    await expect(page.getByText('Ring twice')).toBeVisible();
  });
});
