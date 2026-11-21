import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { STOREFRONT_URL, storeUrl } from '../support/urls.ts';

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
    for (const host of [undefined, 'no-such-store.stores.localhost:3000']) {
      const response = await request.get(`${STOREFRONT_URL}/healthz`, {
        ...(host === undefined ? {} : { headers: { host } }),
      });
      expect(response.status(), host).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    }
  });

  test('reaches the API, which reaches its database, on any host', async ({ request }) => {
    const response = await request.get(`${STOREFRONT_URL}/healthz/api`, {
      headers: { host: 'no-such-store.stores.localhost:3000' },
    });

    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
