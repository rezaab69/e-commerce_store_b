// P3-WP8 Verify: a store made through the Admin API, with a product that has an image and a
// collection, describes each page to search engines (title, description, canonical address, Open
// Graph) with structured data that validates; tells crawlers what to read in robots.txt and its
// sitemaps; and shows the product image's color until the image arrives, fetched first.
import { expect, type Page, test } from '@playwright/test';

import { pngImage } from '../support/images.ts';
import {
  createCollection,
  createProduct,
  createStore,
  signedUpMerchant,
  uploadImage,
} from '../support/merchant.ts';
import { structuredDataOf } from '../support/structured-data.ts';
import { STOREFRONT_URL, storeUrl } from '../support/urls.ts';

// Handles and addresses must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** The image's color: brass, with a lighter band across its middle. */
const BRASS = [176, 141, 87] as const;

async function meta(page: Page, selector: string): Promise<string | null> {
  return page.locator(`head ${selector}`).first().getAttribute('content');
}

test.describe.serial('search engines and media performance', () => {
  // Signing up waits for the worker's email, inspection waits for the worker, and development
  // servers compile each route on first use.
  test.slow();

  let handle = '';
  let product = '';
  let collection = '';

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`seo-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Brass & Paper',
      handle: `seo-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    handle = store.handle;
    const image = await uploadImage(merchant, store.id, pngImage(1200, 900, BRASS), 'lamp.png');
    const created = await createProduct(merchant, store.id, {
      title: 'Brass desk lamp',
      vendor: 'Lamp Works',
      productType: 'Lamp',
      tags: [],
      price: 8_900,
      option: { name: 'Finish', values: ['Polished', 'Brushed'] },
      media: [image],
    });
    product = created.handle;
    collection = (await createCollection(merchant, store.id, 'Desk lamps', [created.id])).handle;
  });

  test('describe every page, with structured data that validates', async ({ page }) => {
    const pages = [
      {
        path: '/',
        title: 'Brass & Paper',
        types: ['Organization', 'WebSite'],
      },
      {
        path: `/products/${product}`,
        title: 'Brass desk lamp – Brass & Paper',
        types: ['Product', 'BreadcrumbList'],
      },
      {
        path: `/collections/${collection}`,
        title: 'Desk lamps – Brass & Paper',
        types: ['BreadcrumbList'],
      },
    ];
    for (const { path, title, types } of pages) {
      const response = await page.goto(storeUrl(handle, path));
      expect(response?.status(), path).toBe(200);
      await expect(page).toHaveTitle(title);
      const url = storeUrl(handle, path);
      await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href', url);
      expect(await meta(page, 'meta[name="description"]'), path).toBeTruthy();
      expect(await meta(page, 'meta[property="og:title"]'), path).toBe(title);
      expect(await meta(page, 'meta[property="og:url"]'), path).toBe(url);
      // Indexed: no robots tag says otherwise.
      await expect(page.locator('head meta[name="robots"]')).toHaveCount(0);

      const data = await structuredDataOf(await page.content());
      expect(data.types, path).toEqual(types);
      expect(data.errors, path).toEqual([]);
    }

    // The product's offers and picture, for rich results.
    await page.goto(storeUrl(handle, `/products/${product}`));
    expect(await meta(page, 'meta[property="og:type"]')).toBe('product');
    expect(await meta(page, 'meta[property="product:price:amount"]')).toBe('89.00');
    expect(await meta(page, 'meta[property="og:image"]')).toMatch(/^https?:\/\//);
    const [json] = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(JSON.parse(json ?? '{}')).toMatchObject({
      '@type': 'Product',
      name: 'Brass desk lamp',
      brand: { '@type': 'Brand', name: 'Lamp Works' },
      image: [expect.stringMatching(/^https?:\/\//)],
      offers: [
        { price: '89.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
        { price: '89.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
      ],
    });
  });

  test('tell crawlers what to read', async ({ request }) => {
    const host = new URL(storeUrl(handle)).host;
    const get = (path: string) => request.get(`${STOREFRONT_URL}${path}`, { headers: { host } });

    const robots = await get('/robots.txt');
    expect(robots.status()).toBe(200);
    const rules = await robots.text();
    expect(rules).toContain('Disallow: /search');
    expect(rules).toContain(`Sitemap: ${storeUrl(handle, '/sitemap.xml')}`);

    const index = await (await get('/sitemap.xml')).text();
    for (const map of ['pages', 'products-1', 'collections-1']) {
      expect(index).toContain(`<loc>${storeUrl(handle, `/sitemap/${map}.xml`)}</loc>`);
    }
    expect(await (await get('/sitemap/products-1.xml')).text()).toContain(
      `<loc>${storeUrl(handle, `/products/${product}`)}</loc>`,
    );
    expect(await (await get('/sitemap/collections-1.xml')).text()).toContain(
      `<loc>${storeUrl(handle, `/collections/${collection}`)}</loc>`,
    );
    expect((await get('/sitemap/products-2.xml')).status()).toBe(404);
  });

  test('show the image’s color while it loads, and fetch it first', async ({ page }) => {
    await page.goto(storeUrl(handle, `/products/${product}`));

    // The product's first image is the page's largest above the fold.
    const image = page.locator('main img[fetchpriority="high"]').first();
    const color = await image.evaluate((element) => getComputedStyle(element).backgroundColor);
    const [red = 0, green = 0, blue = 0] = (color.match(/\d+/g) ?? []).map(Number);
    // The average of brass and its lighter band, as imgproxy squeezes it into one pixel.
    for (const [channel, expected] of [
      [red, BRASS[0]],
      [green, BRASS[1]],
      [blue, BRASS[2]],
    ] as const) {
      expect(channel - expected).toBeGreaterThanOrEqual(0);
      expect(channel - expected).toBeLessThanOrEqual(16);
    }
    await expect(image).toHaveAttribute('loading', 'eager');
    const srcset = (await image.getAttribute('srcset')) ?? '';
    expect(srcset).toContain(' 640w');
    // React announces it as the section streams in: each section has its own boundary, so the
    // preload reaches the head only when the section is ready before the document's head is sent.
    await expect(
      page.locator(`link[rel="preload"][as="image"][imagesrcset="${srcset}"]`),
    ).toHaveCount(1);
  });
});
