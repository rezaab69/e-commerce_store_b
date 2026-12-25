// P5-WP6 Verify: a product whose handle changed is found at its old address, permanently. With it, what
// a merchant writes and what a shopper sends: a page, a blog with its feed, and the contact form.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { emailedSubjects } from '../support/mail.ts';
import {
  createProduct,
  createStore,
  merchantCall,
  publishTemplate,
  signedUpMerchant,
} from '../support/merchant.ts';
import { STOREFRONT_URL, storeUrl } from '../support/urls.ts';

// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

test('content reaches shoppers, and old addresses lead on', async ({ page, request }, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(240_000);
  const name = `content-${info.project.name}-${RUN}`;
  const email = `${name}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Lanterns',
    handle: name,
    defaultLocale: 'en',
  });
  const call = (method: string, path: string, body?: object, version?: number) =>
    merchantCall(merchant, method, `/admin/v1/stores/${store.id}${path}`, body, version);
  /** What the storefront answers itself, without following. */
  const answer = (path: string) =>
    request.get(`${STOREFRONT_URL}${path}`, {
      headers: { host: `${store.handle}.stores.localhost` },
      maxRedirects: 0,
    });

  // The old address of a product, with the query a shopper came with.
  const product = await createProduct(merchant, store.id, {
    title: 'Paper lantern',
    vendor: 'Lanterns',
    productType: 'Lantern',
    tags: [],
    price: 2_400,
  });
  await page.goto(storeUrl(store.handle, '/products/paper-lantern'));
  await expect(page.getByRole('heading', { level: 1, name: 'Paper lantern' })).toBeVisible();
  const read = await call('GET', `/products/${product.id}`);
  await call('PATCH', `/products/${product.id}`, { handle: 'rice-lantern' }, Number(read.version));
  await expect
    .poll(async () => (await answer('/products/paper-lantern')).status(), { timeout: 30_000 })
    .toBe(308);
  const moved = await answer('/products/paper-lantern?utm=mail');
  expect(new URL(moved.headers().location ?? '').pathname).toBe('/products/rice-lantern');
  await page.goto(storeUrl(store.handle, '/products/paper-lantern?utm=mail'));
  await expect(page).toHaveURL(/\/products\/rice-lantern\?utm=mail$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Paper lantern' })).toBeVisible();

  // A blog with an article, and its feed.
  const blog = await call('POST', '/blogs', { title: 'News' });
  await call('POST', `/blogs/${String(blog.id)}/articles`, {
    title: 'We are open',
    bodyHtml: '<p>Come and see.</p>',
    authorName: 'Ada',
    published: true,
  });
  await page.goto(storeUrl(store.handle, '/blogs/news'));
  await page.getByRole('link', { name: 'We are open' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'We are open' })).toBeVisible();
  await expectAccessible(page);
  const feed = await answer('/blogs/news/feed.xml');
  expect(feed.headers()['content-type']).toContain('application/rss+xml');
  expect(await feed.text()).toContain('<title>We are open</title>');

  // A page with the contact form, which reaches the merchant's mailbox.
  await publishTemplate(merchant, store.id, 'page', {
    schemaVersion: 1,
    sections: { main: { type: 'main-page' }, form: { type: 'contact-form' } },
    order: ['main', 'form'],
  });
  await call('POST', '/pages', { title: 'Contact', bodyHtml: '<p>Hi.</p>', published: true });
  await page.goto(storeUrl(store.handle, '/pages/contact'));
  await expect(page.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Name').fill('Grace');
  await page.getByLabel('Email').fill('grace@example.test');
  await page.getByLabel('Message').fill('Do you ship to Kiel?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Your message is on its way to us.')).toBeVisible({
    timeout: 30_000,
  });
  await expect
    .poll(async () => (await emailedSubjects(email)).some((subject) => subject.includes('Grace')), {
      timeout: 30_000,
    })
    .toBe(true);
});
