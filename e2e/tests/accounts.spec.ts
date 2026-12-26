// P4-WP3 Verify: a shopper signs in with a code sent by email, keeps addresses and details, and
// finds the cart they filled on another device; the same email in two stores is two customers, and
// a session of one store is none in the other. The merchant finds the customer in the admin.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { emailedCode } from '../support/mail.ts';
import {
  type CreatedProduct,
  createProduct,
  createStore,
  type Merchant,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Signs in at the store with the code emailed to `email`, which has received no other. */
async function signIn(page: Page, handle: string, email: string): Promise<void> {
  await page.goto(storeUrl(handle, '/account'));
  await expect(page).toHaveURL(storeUrl(handle, '/account/sign-in'));
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Six-digit code').fill(await emailedCode(email));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(storeUrl(handle, '/account'));
}

const sessionOf = async (context: BrowserContext, handle: string) =>
  (await context.cookies(storeUrl(handle))).find(({ name }) => name === 'sb_customer');

test.describe.serial('customer accounts', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  let project = '';
  let merchant: Merchant = { cookie: '', organizationId: '' };
  let store = { id: '', handle: '' };
  let mug: CreatedProduct = { id: '', handle: '', variants: {} };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    project = info.project.name;
    merchant = await signedUpMerchant(`accounts-${project}-${RUN}@example.test`);
    store = await createStore(merchant, {
      name: 'Lantern Loft',
      handle: `accounts-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    mug = await createProduct(merchant, store.id, {
      title: 'Stoneware mug',
      vendor: 'Kiln',
      productType: 'Mug',
      tags: [],
      price: 1_800,
    });
  });

  test('signs in with a code, keeps an address and details, and signs out', async ({
    page,
    context,
  }) => {
    const email = `ada-${project}-${RUN}@example.test`;
    const violations: string[] = [];
    page.on('console', (message) => {
      if (/content.security.policy/i.test(message.text())) violations.push(message.text());
    });
    await page.goto(storeUrl(store.handle));
    await page.getByRole('banner').getByRole('link', { name: 'Account' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Email').fill('ada');
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByText('Enter an email address')).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible();
    await expectAccessible(page);

    const code = await emailedCode(email);
    await page.getByLabel('Six-digit code').fill(code === '000000' ? '111111' : '000000');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('This code is wrong or has expired.')).toBeVisible();
    await page.getByLabel('Six-digit code').fill(code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('You have no orders yet.')).toBeVisible();
    await expectAccessible(page);
    const session = await sessionOf(context, store.handle);
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(session?.domain).toBe(new URL(storeUrl(store.handle)).hostname);

    await page.getByRole('link', { name: 'Addresses' }).click();
    await page.getByRole('link', { name: 'Add an address' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    // The store’s country needs an address, a city and a postal code.
    await expect(page.getByText('Fill in this field.')).toHaveCount(3);
    await expectAccessible(page);
    // Another country has other fields: its form is loaded, without a script.
    await page.getByLabel('Country').selectOption('GB');
    await page.getByRole('button', { name: 'Change country' }).click();
    await page.getByLabel('Address', { exact: true }).fill('12 St James’s Square');
    await page.getByLabel('Town or city').fill('London');
    await page.getByLabel('Postal code').fill('sw1y 4jh');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('The address was saved.')).toBeVisible();
    await expect(page.getByText('United Kingdom')).toBeVisible();
    await expect(page.getByText('Default address')).toBeVisible();
    await expectAccessible(page);

    await page.getByRole('link', { name: 'Profile' }).click();
    await page.getByLabel('First name').fill('Ada');
    await page.getByLabel('Last name').fill('Byron');
    await page.getByLabel('Email me news and offers').check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Your changes were saved.')).toBeVisible();
    await expect(page.getByLabel('Email me news and offers')).toBeChecked();
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(storeUrl(store.handle));
    expect(await sessionOf(context, store.handle)).toBeUndefined();
    await page.goto(storeUrl(store.handle, '/account/profile'));
    await expect(page).toHaveURL(storeUrl(store.handle, '/account/sign-in'));
    expect(violations).toEqual([]);
  });

  test('is one customer per store, and a session of one store is none in another', async ({
    page,
    context,
  }) => {
    const other = await createStore(merchant, {
      name: 'Second Loft',
      handle: `accounts2-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    const email = `eve-${project}-${RUN}@example.test`;
    await signIn(page, store.handle, email);
    const session = await sessionOf(context, store.handle);
    await page.goto(storeUrl(store.handle, '/account/profile'));
    await page.getByLabel('First name').fill('Eve');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Your changes were saved.')).toBeVisible();

    // The browser keeps each store's cookie to itself; carried over by hand, it opens nothing.
    expect(await sessionOf(context, other.handle)).toBeUndefined();
    await context.addCookies([
      { name: 'sb_customer', value: session?.value ?? '', url: storeUrl(other.handle) },
    ]);
    await page.goto(storeUrl(other.handle, '/account/profile'));
    await expect(page).toHaveURL(storeUrl(other.handle, '/account/sign-in'));
    expect(await sessionOf(context, other.handle)).toBeUndefined();
    // Still signed in where they were.
    await page.goto(storeUrl(store.handle, '/account/profile'));
    await expect(page.getByLabel('First name')).toHaveValue('Eve');
  });

  test('finds the cart on another device, merged with the one there', async ({ browser, page }) => {
    const email = `max-${project}-${RUN}@example.test`;
    const product = storeUrl(store.handle, `/products/${mug.handle}`);
    await page.goto(product);
    // The page's script runs: a click before it leads to the cart's page instead.
    await expect(page.locator('form input[name="id"]')).toBeAttached();
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.getByRole('dialog').getByText('Stoneware mug')).toBeVisible();
    await signIn(page, store.handle, email);

    // The other device signs in with a code of its own: the newest email has it.
    const context = await browser.newContext();
    const phone = await context.newPage();
    await phone.goto(storeUrl(store.handle, '/account/sign-in'));
    const first = await emailedCode(email);
    await phone.getByLabel('Email').fill(email);
    await phone.getByRole('button', { name: 'Send code' }).click();
    await expect.poll(() => emailedCode(email), { timeout: 30_000 }).not.toBe(first);
    await phone.getByLabel('Six-digit code').fill(await emailedCode(email));
    await phone.getByRole('button', { name: 'Sign in' }).click();
    await expect(phone.getByText(`Signed in as ${email}`)).toBeVisible();
    await phone.goto(storeUrl(store.handle, '/cart'));
    const quantity = phone.locator('main').getByRole('spinbutton');
    await expect(quantity).toHaveValue('1');
    await quantity.fill('3');
    await quantity.press('Enter');
    await expect(phone.locator('main').getByText('54.00').first()).toBeVisible();

    // The first device's cart was taken over; it follows.
    await page.goto(storeUrl(store.handle, '/cart'));
    await expect(page.locator('main').getByRole('spinbutton')).toHaveValue('3');
    await context.close();
  });

  test('shows the customer to the merchant, who can turn accounts off', async ({
    page,
    context,
  }) => {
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
    await page.goto(`${ADMIN_URL}/stores/${store.id}/customers`);
    const table = page.getByRole('table', { name: 'Customers' });
    // A development server compiles the admin's screen on its first use.
    await expect(table).toBeVisible({ timeout: 30_000 });
    await expect(table.getByRole('row')).toHaveCount(4);
    await expectAccessible(page);
    await table.getByRole('link', { name: 'Ada Byron' }).click();
    await expect(page.getByText(/Agreed on .* \(in their account\)/)).toBeVisible();
    await expect(page.getByText('12 St James’s Square')).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Edit 12 St James’s Square' }).click();
    await expect(page.getByRole('dialog', { name: 'Edit address' })).toBeVisible();
    await expectAccessible(page);

    await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/customer-accounts`);
    await page.getByLabel('Customers can sign in to an account').uncheck();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();
    // The storefront keeps what it knows of a host for up to 30 seconds.
    await expect
      .poll(async () => (await page.goto(storeUrl(store.handle, '/account')))?.status(), {
        timeout: 45_000,
      })
      .toBe(404);
  });
});
