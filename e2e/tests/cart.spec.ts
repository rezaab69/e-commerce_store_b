// P4-WP2 Verify: a shopper adds, changes and removes on the store's own pages; the cart survives a
// reload; concurrent changes of one cart all count; a price that changed is told once. The cart is
// the shopper's own: its cookie is out of reach of scripts, and another site cannot change it.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  changePrice,
  type CreatedProduct,
  createProduct,
  createStore,
  createVariantProduct,
  type Merchant,
  signedUpMerchant,
} from '../support/merchant.ts';
import { playgroundUrl, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

interface Answer {
  readonly status: number;
  readonly cart: { readonly itemCount: number } | null;
  readonly message: string | null;
}

/** Adds one unit `times` at once from the page, as as many open tabs would. */
function addAtOnce(page: Page, variantId: string, times: number): Promise<Answer[]> {
  return page.evaluate(
    ([id, count]) =>
      Promise.all(
        Array.from({ length: count }, async () => {
          const response = await fetch('/cart/add', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ variantId: id, quantity: 1 }),
          });
          const answer = (await response.json()) as Omit<Answer, 'status'>;
          return { ...answer, status: response.status };
        }),
      ),
    [variantId, times] as const,
  );
}

test.describe.serial('cart', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  let merchant: Merchant = { cookie: '', organizationId: '' };
  let store = { id: '', handle: '' };
  let lantern: CreatedProduct = { id: '', handle: '', variants: {} };
  let mug: CreatedProduct = { id: '', handle: '', variants: {} };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    merchant = await signedUpMerchant(`cart-${project}-${RUN}@example.test`);
    store = await createStore(merchant, {
      name: 'Lantern Loft',
      handle: `cart-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    lantern = await createVariantProduct(merchant, store.id, 'Paper lantern');
    mug = await createProduct(merchant, store.id, {
      title: 'Stoneware mug',
      vendor: 'Kiln',
      productType: 'Mug',
      tags: [],
      price: 1_800,
    });
  });

  test('adds, survives a reload, changes and removes', async ({ page, context }) => {
    const header = page.getByRole('banner');
    const drawer = page.getByRole('dialog', { name: 'Your cart' });

    await page.goto(storeUrl(store.handle, `/products/${lantern.handle}`));
    // The page's script runs: a click before it leads to the cart's page, which has its own test.
    await expect(page.locator('form input[name="id"]')).toBeAttached();
    await page.getByRole('radio', { name: 'Blue', exact: true }).check();
    await page.getByRole('button', { name: 'Increase quantity' }).click();
    await page.getByRole('button', { name: 'Add to cart' }).click();

    await expect(drawer.getByText('S / Blue')).toBeVisible();
    await expect(drawer.getByRole('spinbutton', { name: 'Quantity Paper lantern' })).toHaveValue(
      '2',
    );
    await expect(drawer.getByText('58.00').last()).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('button', { name: 'Add to cart' })).toBeFocused();

    await page.goto(storeUrl(store.handle, `/products/${mug.handle}`));
    await expect(header.getByRole('link', { name: 'Cart 2 items' })).toBeVisible();
    await expect(page.locator('form input[name="id"]')).toBeAttached();
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(drawer.getByText('Stoneware mug')).toBeVisible();
    await drawer.getByRole('link', { name: 'View cart' }).click();

    // The cart's page, and again after a reload: the store remembers it.
    await expect(page).toHaveURL(storeUrl(store.handle, '/cart'));
    const main = page.locator('main');
    for (const again of [false, true]) {
      if (again) await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Your cart' })).toBeVisible();
      await expect(main.getByRole('listitem')).toHaveCount(2);
      await expect(header.getByRole('link', { name: 'Cart 3 items' })).toBeVisible();
      await expect(main.getByText('76.00')).toBeVisible();
    }
    await expectAccessible(page);

    await main.getByRole('button', { name: 'Increase quantity Stoneware mug' }).click();
    await expect(main.getByText('94.00')).toBeVisible();
    const lanterns = main.getByRole('spinbutton', { name: 'Quantity Paper lantern' });
    await lanterns.fill('10');
    await lanterns.press('Enter');
    await expect(main.getByText('326.00')).toBeVisible();
    await main.getByRole('button', { name: 'Remove Paper lantern' }).click();
    await expect(main.getByRole('listitem')).toHaveCount(1);
    await expect(main.getByText('36.00').last()).toBeVisible();
    await main.getByRole('button', { name: 'Remove Stoneware mug' }).click();
    await expect(main.getByText('Your cart is empty.')).toBeVisible();
    await page.reload();
    await expect(main.getByText('Your cart is empty.')).toBeVisible();

    // The cart's secret is the browser's to send, and no script's to read.
    const cookie = (await context.cookies()).find(({ name }) => name === 'sb_cart');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.domain).toBe(new URL(storeUrl(store.handle)).hostname);
    expect(await page.evaluate(() => document.cookie)).not.toContain('sb_cart');
  });

  test('counts every one of several changes at once, from two tabs', async ({ page, context }) => {
    const id = Object.values(mug.variants)[0] ?? '';
    await page.goto(storeUrl(store.handle, '/cart'));
    await expect(page.locator('main').getByText('Your cart is empty.')).toBeVisible();
    // The first creates the cart both tabs share.
    expect(await addAtOnce(page, id, 1)).toMatchObject([{ status: 200, cart: { itemCount: 1 } }]);

    const other = await context.newPage();
    await other.goto(storeUrl(store.handle, '/cart'));
    const answers = (await Promise.all([addAtOnce(page, id, 4), addAtOnce(other, id, 4)])).flat();
    expect(answers.map(({ status }) => status)).toEqual(Array.from({ length: 8 }, () => 200));
    // Each saw a cart of its own turn: none was lost, none counted twice.
    expect(answers.map(({ cart }) => cart?.itemCount).sort()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);

    await page.reload();
    await expect(page.locator('main').getByRole('spinbutton')).toHaveValue('9');
  });

  test('tells a price that changed, until it is dismissed', async ({ page }) => {
    await page.goto(storeUrl(store.handle, `/products/${mug.handle}`));
    await page.getByRole('button', { name: 'Add to cart' }).click();
    // In the drawer, or on the cart's page when the click came before the page's script.
    await expect(page.locator('.cart').getByText('Stoneware mug')).toBeVisible();
    await changePrice(merchant, store.id, mug.id, 2_000);

    // The first page after the change shows only the count; the cart still tells.
    await page.goto(storeUrl(store.handle));
    await expect(page.getByRole('link', { name: 'Cart 1 item' })).toBeVisible();
    await page.goto(storeUrl(store.handle, '/cart'));
    const changes = page.getByRole('group', { name: 'What changed in your cart' });
    await expect(changes).toContainText(/Stoneware mug changed from .*18\.00 to .*20\.00/);
    await changes.getByRole('button', { name: 'Dismiss these changes' }).click();
    await expect(changes).toBeHidden();
    await page.reload();
    await expect(page.locator('main').getByText('20.00').first()).toBeVisible();
    await expect(changes).toBeHidden();
  });

  test('refuses what is sold out, and a page of a sibling host', async ({ page }) => {
    const id = Object.values(mug.variants)[0] ?? '';
    await page.goto(storeUrl(store.handle, '/cart'));
    const [soldOut] = await addAtOnce(page, lantern.variants['L / Blue'] ?? '', 1);
    expect(soldOut).toMatchObject({ status: 409, message: 'This is sold out.' });
    expect(await addAtOnce(page, id, 1)).toMatchObject([{ cart: { itemCount: 1 } }]);

    // A page beside the store under one domain is the same site: the browser sends the cookie along.
    const target = storeUrl(store.handle, '/cart/add');
    await page.goto(playgroundUrl({ view: 'templates/404' }));
    const refused = page.waitForResponse(target);
    await page.evaluate(
      ([url, variantId]) =>
        fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          credentials: 'include',
          body: new URLSearchParams({ id: variantId, quantity: '5' }),
        }).then(() => undefined),
      [target, id] as const,
    );
    expect((await refused).status()).toBe(403);
    await page.goto(storeUrl(store.handle, '/cart'));
    await expect(page.locator('main').getByRole('spinbutton')).toHaveValue('1');
  });

  test('adds what was picked before the page’s script has loaded', async ({ page }) => {
    // The scripts wait until the test lets them through, as on a slow connection.
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/_next\/.*\.js/, async (route) => {
      await released;
      await route.continue();
    });
    const product = storeUrl(store.handle, `/products/${lantern.handle}`);
    await page.goto(product, { waitUntil: 'commit' });
    await page.getByRole('radio', { name: 'Blue', exact: true }).check();
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page).toHaveURL(storeUrl(store.handle, '/cart'));
    release();
    const main = page.locator('main');
    await expect(main.getByText('S / Blue')).toBeVisible({ timeout: 30_000 });
    await expect(main.getByRole('spinbutton')).toHaveValue('1');
  });

  test('keeps what was picked before the page’s script ran', async ({ page }) => {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/_next\/.*\.js/, async (route) => {
      await released;
      await route.continue();
    });
    await page.goto(storeUrl(store.handle, `/products/${lantern.handle}`), {
      waitUntil: 'commit',
    });
    const blue = page.getByRole('radio', { name: 'Blue', exact: true });
    await blue.check();
    release();
    // The page's script runs: the form names a variant itself.
    const id = page.locator('form input[name="id"]');
    await expect(id).toBeAttached({ timeout: 30_000 });
    await expect(blue).toBeChecked();
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.getByRole('dialog').getByText('S / Blue')).toBeVisible();
  });

  test('takes a shopper without JavaScript to the cart’s page', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(storeUrl(store.handle, `/products/${mug.handle}`));
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page).toHaveURL(storeUrl(store.handle, '/cart'));
    // Text queries pass over `noscript`; the element is shown all the same.
    await expect(page.locator('noscript p')).toBeVisible();
    await expect(page.locator('noscript p')).toContainText('Your cart needs JavaScript.');
    await expect(page.locator('.cart')).toBeHidden();
    expect((await context.cookies()).map(({ name }) => name)).toContain('sb_cart');
    await context.close();
  });
});
