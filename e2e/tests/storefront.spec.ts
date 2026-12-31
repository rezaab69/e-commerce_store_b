import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  createCollection,
  createProduct,
  createStore,
  publishTemplate,
  signedUpMerchant,
} from '../support/merchant.ts';
import { STOREFRONT_URL, STORES_PORT, storeUrl } from '../support/urls.ts';

// Handles and addresses must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** The home page of a store: one rich-text section with this heading. */
function homeWith(heading: string) {
  return {
    schemaVersion: 1,
    sections: { intro: { type: 'rich-text', settings: { heading, alignment: 'center' } } },
    order: ['intro'],
  };
}

test.describe('storefront', () => {
  test('answers an unknown store with the platform 404', async ({ page }) => {
    const response = await page.goto(storeUrl('no-such-store'));

    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('heading', { level: 1, name: 'This store does not exist' }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expectAccessible(page);
  });

  test('never serves a page for an unknown host, whatever the path', async ({ page }) => {
    for (const url of [storeUrl('no-such-store', '/products/lamp'), `${STOREFRONT_URL}/`]) {
      const response = await page.goto(url);
      expect(response?.status(), url).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('This store does not exist');
    }
  });

  test('answers its health route on any host', async ({ request }) => {
    // Browsers resolve subdomains of localhost themselves; the request API asks the operating
    // system, which may not. So the store host travels in the Host header instead.
    for (const host of [undefined, `no-such-store.stores.localhost:${STORES_PORT}`]) {
      const response = await request.get(`${STOREFRONT_URL}/healthz`, {
        ...(host === undefined ? {} : { headers: { host } }),
      });
      expect(response.status(), host).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    }
  });

  test('reaches the API, which reaches its database, on any host', async ({ request }) => {
    const response = await request.get(`${STOREFRONT_URL}/healthz/api`, {
      headers: { host: `no-such-store.stores.localhost:${STORES_PORT}` },
    });

    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});

// P3-WP4 Verify: stores render by host, each with its own theme content and language.
test.describe.serial('store pages', () => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.slow();

  const handles = { lamps: '', tees: '' };
  const persian = { product: '', collection: '' };

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`storefront-${project}-${RUN}@example.test`);
    const lamps = await createStore(merchant, {
      name: 'Lamp Works',
      handle: `sfl-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    const tees = await createStore(merchant, {
      name: 'Hemden Haus',
      handle: `sft-${project}-${RUN}`,
      defaultLocale: 'de',
    });
    await publishTemplate(merchant, lamps.id, 'index', homeWith('Light for every desk'));
    await publishTemplate(merchant, tees.id, 'index', homeWith('Hemden für jeden Tag'));
    const blouse = await createProduct(merchant, lamps.id, {
      title: 'پیراهن بلند نخی زنانه',
      vendor: 'Lumen',
      productType: 'Shirt',
      tags: [],
      price: 5_000,
    });
    const clothes = await createCollection(merchant, lamps.id, 'لباس زنانه', [blouse.id]);
    persian.product = blouse.handle;
    persian.collection = clothes.handle;
    handles.lamps = lamps.handle;
    handles.tees = tees.handle;
  });

  test('two stores render differently by host', async ({ page }) => {
    for (const [handle, heading, lang] of [
      [handles.lamps, 'Light for every desk', 'en'],
      [handles.tees, 'Hemden für jeden Tag', 'de'],
    ] as const) {
      const response = await page.goto(storeUrl(handle));

      expect(response?.status(), handle).toBe(200);
      expect(response?.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
      await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
      await expect(page.locator('[data-sb-section-type="header"]')).toHaveCount(1);
      await expect(page.locator('main [data-sb-section-type="rich-text"]')).toHaveCount(1);
      await expectAccessible(page);
    }
    // Each heading is its own store's only.
    await page.goto(storeUrl(handles.tees));
    await expect(page.getByText('Light for every desk')).toHaveCount(0);
  });

  // Browsers send such an address percent-encoded, and Next.js hands it on that way.
  test('shows products and collections whose addresses are not Latin', async ({ page }) => {
    expect(persian.collection).toBe('لباس-زنانه');
    const collection = await page.goto(
      storeUrl(handles.lamps, `/collections/${persian.collection}`),
    );
    expect(collection?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'لباس زنانه' })).toBeVisible();
    const link = page.locator('main').getByRole('link', { name: 'پیراهن بلند نخی زنانه' }).first();
    await expect(link).toBeVisible();

    const product = await page.goto(storeUrl(handles.lamps, `/products/${persian.product}`));
    expect(product?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { level: 1, name: 'پیراهن بلند نخی زنانه' }),
    ).toBeVisible();
    const path = `/products/${encodeURIComponent(persian.product)}`;
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`${path}$`, 'u'),
    );
  });

  test("answers a page that does not exist with the theme's 404 page", async ({ page }) => {
    for (const path of ['/no/such/page', '/products/no-such-product']) {
      const response = await page.goto(storeUrl(handles.lamps, path));

      expect(response?.status(), path).toBe(404);
      await expect(page.locator('main#main-content')).toBeAttached();
      await expect(page.locator('[data-sb-section-type="header"]')).toHaveCount(1);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    }
  });

  // NFR-COMP-02 (P3-WP10): the 404 page is rendered on the server, so it reads without JavaScript.
  test('renders its 404 page on the server, readable without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    for (const path of ['/no/such/page', '/products/no-such-product', '/collections/none']) {
      const response = await page.goto(storeUrl(handles.lamps, path));

      expect(response?.status(), path).toBe(404);
      expect(await response?.text(), path).not.toContain('__next_error__');
      await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Continue shopping' })).toBeVisible();
    }
    await context.close();
  });

  test('refuses a preview token the API does not accept, and keeps drafts private', async ({
    page,
  }) => {
    const response = await page.goto(storeUrl(handles.lamps, '/?preview=v1.local.forged.token'));

    await expect(
      page.getByRole('heading', { level: 1, name: 'This preview has expired' }),
    ).toBeVisible();
    const headers = response?.headers() ?? {};
    expect(headers['cache-control']).toContain('no-store');
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(headers['content-security-policy']).toBe('frame-ancestors http://localhost:5173');
    await expect(page.getByText('Light for every desk')).toHaveCount(0);
  });
});
