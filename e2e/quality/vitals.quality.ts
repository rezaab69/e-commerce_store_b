// P3.10.5: a sampled page view sends its Core Web Vitals to the store's own host, which records
// them. The storefront runs with `WEB_VITALS_SAMPLE_RATE=1` here, so every page view is sampled.
import { expect, test } from '@playwright/test';

import { STOREFRONT_URL, STORES_PORT, storeUrl } from '../support/urls.ts';
import { readQualityStore } from './store.ts';

test('a page view sends its Core Web Vitals to the store, which records them', async ({ page }) => {
  const { handle, paths } = readQualityStore();
  const sent = new Map<string, number>();
  page.on('requestfinished', async (request) => {
    if (new URL(request.url()).pathname !== '/web-vitals') return;
    const { name } = JSON.parse(request.postData() ?? '{}') as { name?: string };
    sent.set(name ?? '?', (await request.response())?.status() ?? 0);
  });

  await page.goto(storeUrl(handle, paths.product));
  // FCP and TTFB are known at once, LCP once the shopper interacts. CLS and INP are sent when the
  // page is hidden, which a test's navigation does not reliably do; the same beacon carries them.
  await page.getByRole('heading', { level: 1 }).click();

  await expect
    .poll(() => [...sent.keys()].sort())
    .toEqual(expect.arrayContaining(['FCP', 'LCP', 'TTFB']));
  for (const [name, status] of sent) expect(status, name).toBe(204);
});

test('the store refuses what is not a measurement', async ({ request }) => {
  const { handle } = readQualityStore();
  // Node.js does not resolve `*.localhost` as browsers do: the store's host goes in the header.
  const response = await request.post(`${STOREFRONT_URL}/web-vitals`, {
    headers: { host: `${handle}.stores.localhost:${STORES_PORT}` },
    data: JSON.stringify({ name: 'LCP', value: -1, rating: 'good', path: '/' }),
  });
  expect(response.status()).toBe(400);
  expect(response.headers()['cache-control']).toMatch(/\bno-store\b/);
});
