// P3-WP9 Verify: a price changed through the Admin API is on the storefront within five seconds
// (NFR-PERF-10), while the storefront serves the product from the shared cache; and two stores'
// pages at the same path never share a cache entry, neither in the shared cache nor at the CDN,
// whose key and purge tag are the store's.
import { expect, type Page, test } from '@playwright/test';

import {
  changePrice,
  createProduct,
  createStore,
  type Merchant,
  signedUpMerchant,
} from '../support/merchant.ts';
import { storeUrl } from '../support/urls.ts';

const VISIBLE_WITHIN = 5_000;

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** The product page's price, as the reference theme shows it. */
const priceOf = (page: Page) =>
  page
    .locator('main')
    .getByText(/€\s?\d/)
    .first();

test.describe.serial('caching (P3-WP9)', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  // One merchant per project for both tests, with three stores, which the trial plan allows. The
  // Auth API takes five sign-ups and five sign-ins a minute per IP address, every spec shares one,
  // and the specs that sign in through the admin's screens do not wait and try again.
  let merchant: Merchant;

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    merchant = await signedUpMerchant(`cache-${info.project.name}-${RUN}@example.test`);
  });

  test('a price change is visible within five seconds', async ({ page }, info) => {
    const store = await createStore(merchant, {
      name: 'Price Watch',
      handle: `pw-${info.project.name}-${RUN}`,
      defaultLocale: 'en',
    });
    const product = await createProduct(merchant, store.id, {
      title: 'Brass lamp',
      vendor: 'Lumen',
      productType: 'Lamp',
      tags: [],
      price: 5_000,
    });
    const url = storeUrl(store.handle, `/products/${product.handle}`);

    // Twice: the second request is answered from the shared cache.
    await page.goto(url);
    await page.reload();
    await expect(priceOf(page)).toContainText('50.00');

    await changePrice(merchant, store.id, product.id, 6_500);
    const changed = performance.now();
    await expect(async () => {
      await page.reload();
      await expect(priceOf(page)).toContainText('65.00', { timeout: 250 });
    }).toPass({ timeout: VISIBLE_WITHIN, intervals: [100, 250] });

    expect(performance.now() - changed).toBeLessThan(VISIBLE_WITHIN);
  });

  test('two hosts with the same path never share a cache entry', async ({ page }, info) => {
    const stores = [];
    for (const letter of ['a', 'b']) {
      stores.push(
        await createStore(merchant, {
          name: `Twin ${letter.toUpperCase()}`,
          handle: `twin-${letter}-${info.project.name}-${RUN}`,
          defaultLocale: 'en',
        }),
      );
    }
    const handle = `same-lamp-${RUN}`;
    const titles = ['Lamp of twin A', 'Lamp of twin B'];
    for (const [index, store] of stores.entries()) {
      const created = await createProduct(merchant, store.id, {
        title: titles[index] ?? '',
        handle,
        vendor: 'Lumen',
        productType: 'Lamp',
        tags: [],
        price: 1_000 * (index + 1),
      });
      expect(created.handle).toBe(handle);
    }

    // Alternately, so each answer could have come from the other store's entry.
    for (let round = 0; round < 3; round += 1) {
      for (const [index, store] of stores.entries()) {
        const response = await page.goto(storeUrl(store.handle, `/products/${handle}`));
        expect(response?.status()).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(titles[index] ?? '');
        // The CDN keys by host and purges by the store's tag.
        expect(response?.headers()['cache-tag']).toBe(`store:${store.id}`);
      }
    }
  });
});
