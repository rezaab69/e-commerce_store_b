// P5-WP5 Verify: a merchant's own HTML runs, but reads neither the shopper's cookies nor the page
// around it, and their own CSS never reaches the checkout or the account pages (THM-012, T5).
import { expect, test } from '@playwright/test';

import {
  createStore,
  publishTemplate,
  publishThemeSettings,
  signedUpMerchant,
} from '../support/merchant.ts';
import { storeUrl } from '../support/urls.ts';

// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Tries each way out of the frame, and writes in it how each ended. */
const PRYING_HTML = `
<p id="hello">A booking form</p><ul id="outcomes"></ul><div style="height:300px"></div>
<script>
  const attempts = {
    cookie: () => document.cookie,
    page: () => parent.document.title,
    address: () => parent.location.href,
    storage: () => localStorage.length,
    session: () => sessionStorage.length,
    replace: () => { top.location = 'https://evil.example/'; return 'left'; },
  };
  for (const [name, attempt] of Object.entries(attempts)) {
    let outcome;
    try { outcome = 'read: ' + String(attempt()); } catch (error) { outcome = error.name; }
    const item = document.createElement('li');
    item.textContent = name + ' ' + outcome;
    document.getElementById('outcomes').append(item);
  }
  fetch('/cart/data', { credentials: 'include' }).then(
    async (answer) => 'read: ' + (await answer.text()), (error) => error.name,
  ).then((outcome) => {
    const item = document.createElement('li');
    item.textContent = 'cart ' + outcome;
    document.getElementById('outcomes').append(item);
  });
</script>`;

test('custom HTML and CSS stay where they belong', async ({ page, context }, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(180_000);
  const name = `code-${info.project.name}-${RUN}`;
  const merchant = await signedUpMerchant(`${name}@example.test`);
  const store = await createStore(merchant, { name: 'Candles', handle: name, defaultLocale: 'en' });
  await publishTemplate(merchant, store.id, 'index', {
    schemaVersion: 1,
    sections: {
      own: { type: 'custom-html', settings: { html: PRYING_HTML, description: 'Booking' } },
      intro: { type: 'rich-text', settings: { heading: 'About us' } },
    },
    order: ['own', 'intro'],
  });
  await publishThemeSettings(merchant, store.id, {
    customCss: 'body > *, #main-content h2 { letter-spacing: 7px }',
  });

  const origin = new URL(storeUrl(store.handle)).origin;
  await context.addCookies([{ name: 'shopper', value: 'secret', url: origin }]);
  await page.goto(`${origin}/`);
  await page.evaluate(() => {
    localStorage.setItem('shopper', 'secret');
  });
  await page.reload();
  const element = page.locator('iframe[title="Booking"]');
  const frame = page.frameLocator('iframe[title="Booking"]');
  await expect(frame.locator('#hello')).toHaveText('A booking form');
  // The last one asks the store, whose development server compiles the route first.
  await expect(frame.locator('#outcomes li')).toHaveCount(7, { timeout: 60_000 });
  const outcomes = await frame.locator('#outcomes li').allTextContents();
  expect(outcomes).toEqual([
    'cookie SecurityError',
    'page SecurityError',
    'address SecurityError',
    'storage SecurityError',
    'session SecurityError',
    'replace SecurityError',
    'cart TypeError',
  ]);
  await expect(page).toHaveURL(`${origin}/`);
  // The frame is as high as what it holds.
  await expect.poll(async () => (await element.boundingBox())?.height ?? 0).toBeGreaterThan(300);

  const spacing = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).letterSpacing);
  expect(await spacing('#main-content h2')).toBe('7px');
  await page.goto(`${origin}/account/login`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await spacing('main')).not.toBe('7px');
  expect(await page.content()).not.toContain('letter-spacing: 7px');
});
