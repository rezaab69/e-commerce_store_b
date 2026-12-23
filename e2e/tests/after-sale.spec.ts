// P4-WP9 Verify, journeys J5 and J6: a merchant sends an order in two parcels, and the shopper
// follows them on the order's page; then gives money back, for a unit that came back and paid by
// hand, and for a whole cancelled order through the gateway (the stand-in of
// `pnpm --filter @sb/api test-bank`). What races inside the API is
// apps/api/src/after-sale.int.test.ts.
import { expect, type Locator, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { emailedOrderPage, emailedSubjects } from '../support/mail.ts';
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

test.describe.serial('after the sale', () => {
  test.slow();

  let handle = '';
  let storeId = '';
  let cookie = '';
  let lantern: CreatedProduct = { id: '', handle: '', variants: {} };

  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`after-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Lantern Loft',
      handle: `after-${project}-${RUN}`,
      defaultLocale: 'en',
      countryCode: 'IR',
      currencyCode: 'IRR',
    });
    ({ handle, id: storeId } = store);
    ({ cookie } = merchant);
    await openForBusiness(merchant, store.id);
    lantern = await createProduct(merchant, store.id, {
      vendor: 'Kiln',
      productType: 'Lantern',
      tags: [],
      title: 'Paper lantern',
      price: 400_000_00,
    });
    await limitStock(merchant, store.id, lantern, 9);
  });

  test.beforeEach(async ({ context }) => {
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
  });

  /** Buys two lanterns as a guest: 800,000, a tenth of tax and 50,000 of shipping. */
  async function buy(
    page: Page,
    method: RegExp,
    email: string,
  ): Promise<{ name: string; url: string }> {
    for (const quantity of ['1', '2']) {
      await page.goto(storeUrl(handle, `/products/${lantern.handle}`));
      await page.getByRole('button', { name: 'Add to cart' }).click();
      await expect(page.locator('.cart-line').getByRole('spinbutton')).toHaveValue(quantity, FIRST);
    }
    await page.goto(storeUrl(handle, '/checkout'));
    await page.getByLabel('Email', { exact: true }).fill(email, FIRST);
    await page.getByLabel('Last name').first().fill('Lovelace');
    await page.getByLabel('City').first().fill('Tehran');
    await page.getByLabel('Address', { exact: true }).first().fill('12 Valiasr Street');
    await page.getByRole('button', { name: 'Continue to shipping' }).click();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('radio', { name: method }).check();
    await page.getByRole('button', { name: /^Place order/ }).click();
    if (method.source.startsWith('Pay online')) {
      await page.getByRole('link', { name: 'Pay', exact: true }).click(FIRST);
    }
    const heading = page.getByRole('heading', { name: /^Order #/ });
    await expect(heading).toBeVisible(FIRST);
    return { name: ((await heading.textContent()) ?? '').replace('Order ', ''), url: page.url() };
  }

  async function openOrder(page: Page, name: string): Promise<void> {
    await page.goto(`${ADMIN_URL}/stores/${storeId}/orders`);
    await page.getByRole('link', { name, exact: true }).click(FIRST);
    await expect(page.getByRole('heading', { name: `Order ${name}` })).toBeVisible(FIRST);
  }

  const button = (within: Page | Locator, name: string | RegExp) =>
    within.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });

  test('J5: sends an order in two parcels, which the shopper follows', async ({ page }, info) => {
    const ada = `ada-${info.project.name}-${RUN}@example.test`;
    const order = await buy(page, /Cash on delivery/, ada);
    // The email after buying leads back to the order's page (NTF-001).
    expect(await emailedOrderPage(ada)).toBe(order.url);
    await openOrder(page, order.name);
    await button(page, 'Fulfill').click();
    const dialog = page.getByRole('dialog', { name: `Fulfill order ${order.name}` });
    await expect(dialog.getByLabel('Paper lantern')).toHaveValue('2');
    await expectAccessible(page);
    await dialog.getByLabel('Paper lantern').fill('1');
    await dialog.getByLabel('Carrier').fill('Tipax');
    await dialog.getByLabel('Tracking number').fill('TPX-1');
    await dialog.getByLabel('Tracking link').fill('https://tracking.example/TPX-1');
    await button(dialog, 'Mark as sent').click();
    await expect(page.getByText('Partly fulfilled')).toBeVisible();
    const shipments = page.getByRole('list', { name: 'Shipments' });
    await expect(shipments).toContainText('1 × Paper lantern');
    await expect(page.getByText('1 item was sent', { exact: true })).toBeVisible();
    await expectAccessible(page);

    await page.goto(order.url);
    await expect(page.getByText('Partly on its way')).toBeVisible(FIRST);
    await expect(page.getByText('TPX-1')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Follow the parcel' })).toHaveAttribute(
      'href',
      'https://tracking.example/TPX-1',
    );
    await expectAccessible(page);

    await openOrder(page, order.name);
    await button(shipments, 'Edit tracking').click();
    const tracking = page.getByRole('dialog', { name: 'Edit tracking' });
    await tracking.getByLabel('Tracking number').fill('TPX-2');
    await expectAccessible(page);
    await button(tracking, 'Save tracking').click();
    await expect(shipments).toContainText('TPX-2');
    await button(page, 'Fulfill').click();
    await expect(dialog.getByLabel('Paper lantern')).toHaveValue('1');
    await button(dialog, 'Mark as sent').click();
    await expect(page.getByText('Fulfilled', { exact: true })).toBeVisible();
    await expect(button(page, 'Fulfill')).toHaveCount(0);

    await page.goto(order.url);
    await expect(page.getByText('On its way', { exact: false }).first()).toBeVisible(FIRST);
    await expect(page.getByText('TPX-2')).toBeVisible();
    await expect(page.getByText('Partly on its way')).toHaveCount(0);

    // J6, by hand: one came back, and the cash is returned for it.
    await openOrder(page, order.name);
    await button(page, 'Mark as paid').click();
    await button(page.getByRole('alertdialog'), 'Mark as paid').click();
    await button(page, 'Refund').click();
    const refund = page.getByRole('dialog', { name: `Refund order ${order.name}` });
    await refund.getByLabel('Paper lantern').fill('1');
    await expect(
      refund.getByText('The payment was not made through a payment provider.'),
    ).toBeVisible();
    const submit = button(refund, /440,000/);
    await expect(submit).toBeEnabled();
    await expectAccessible(page);
    await submit.click();
    await expect(page.getByText('Partly refunded')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Refunds' })).toContainText('Paid back by staff');
    await expect(page.getByText(/440,000.* paid back by staff/)).toBeVisible();
    await expectAccessible(page);
    await page.goto(order.url);
    await expect(page.getByText(/440,000.* of this has been refunded/)).toBeVisible(FIRST);
    await expectAccessible(page);
    // One email for each thing that happened, and no more.
    await expect
      .poll(() => emailedSubjects(ada), FIRST)
      .toEqual(
        [
          `Order ${order.name} confirmed`,
          `A part of your order ${order.name} is on its way`,
          `New tracking details for your order ${order.name}`,
          `Your order ${order.name} is on its way`,
          `A refund for your order ${order.name}`,
        ].sort(),
      );
  });

  test('J6: cancels a paid order and gives its money back through the gateway', async ({
    page,
  }, info) => {
    const grace = `grace-${info.project.name}-${RUN}@example.test`;
    const order = await buy(page, /Pay online/, grace);
    await openOrder(page, order.name);
    await button(page, 'Cancel order').click();
    const cancel = page.getByRole('dialog', { name: `Cancel order ${order.name}?` });
    await expect(cancel.getByLabel('Refund the payment next')).toBeChecked();
    await expectAccessible(page);
    await button(cancel, 'Cancel order').click();

    const refund = page.getByRole('dialog', { name: `Refund order ${order.name}` });
    await expect(refund.getByLabel('Paper lantern')).toHaveValue('2');
    // The gateway gives back the whole payment or nothing: the shipping belongs to it.
    await expect(
      refund.getByText('The provider refunds only the whole payment at once.'),
    ).toBeVisible();
    await expect(refund.getByLabel(/^Shipping/)).toHaveValue('50000.00');
    const submit = button(refund, /930,000/);
    await expect(submit).toBeEnabled();
    await expect(refund.getByRole('combobox', { name: 'How is it paid back?' })).toContainText(
      'Through the payment provider',
    );
    await expectAccessible(page);
    await submit.click();

    await expect(page.getByText('Refunded', { exact: true }).first()).toBeVisible(FIRST);
    await expect(page.getByText(/930,000.* refunded through the payment provider/)).toBeVisible();
    await expect(page.getByText(/is waiting for the payment provider/)).toHaveCount(0);
    await expectAccessible(page);
    await page.goto(order.url);
    await expect(page.getByText('This order was cancelled.')).toBeVisible(FIRST);
    await expect(page.getByText(/930,000.* of this has been refunded/)).toBeVisible();
    await expect
      .poll(() => emailedSubjects(grace), FIRST)
      .toEqual(
        [
          `Order ${order.name} confirmed`,
          `Your order ${order.name} was cancelled`,
          `A refund for your order ${order.name}`,
        ].sort(),
      );
  });
});
