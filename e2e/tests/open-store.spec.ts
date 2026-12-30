// From a closed store to an open one at its own address (P5-WP7, P5-WP9; TEN-007, DOM-002, DOM-003; J8 as
// far as a developer's machine goes: names under `.localhost` stand for real domains).
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import {
  createStore,
  merchantCall,
  openForBusiness,
  PASSWORD,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL, STORES_PORT, storeUrl } from '../support/urls.ts';

// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

test('a store is protected, launched, and moved to its own domain', async ({
  page,
  browser,
}, info) => {
  // Signing up waits for the worker's email; development servers compile each route on first use.
  test.setTimeout(240_000);
  const name = `open-${info.project.name}-${RUN}`;
  const email = `${name}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Lanterns',
    handle: name,
    defaultLocale: 'en',
    countryCode: 'IR',
    currencyCode: 'IRR',
  });
  const base = `/admin/v1/stores/${store.id}`;
  const visitor = await (await browser.newContext()).newPage();
  const free = (path = '/') => storeUrl(store.handle, path);

  await page.goto(`${ADMIN_URL}/stores/${store.id}/online-store/preferences`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Sign in', exact: true }),
    '/auth/v1/login',
  );
  await page.getByRole('checkbox', { name: 'Ask visitors for a password' }).check();
  await page.getByRole('textbox', { name: 'Password' }).fill('lantern light');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Preferences saved', { exact: true })).toBeVisible();

  // Visitors are asked, wherever they come in; the right password opens every page.
  await expect(async () => {
    await visitor.goto(free('/collections'));
    await expect(visitor).toHaveURL(free('/password'), { timeout: 1_000 });
  }).toPass({ timeout: 45_000 });
  await expect(visitor.getByRole('heading', { name: 'Opening soon' })).toBeVisible();
  await expectAccessible(visitor);
  await visitor.getByLabel('Password').fill('wrong');
  await visitor.getByRole('button', { name: 'Enter the store' }).click();
  await expect(visitor.getByText('That password is not right')).toBeVisible();
  await visitor.getByLabel('Password').fill('lantern light');
  await visitor.getByRole('button', { name: 'Enter the store' }).click();
  await expect(visitor).toHaveURL(free('/'));
  await visitor.goto(free('/collections'));
  await expect(visitor.getByRole('heading', { level: 1, name: 'Collections' })).toBeVisible();

  // Everything the launch asks for, then the launch from Home.
  await openForBusiness(merchant, store.id);
  await merchantCall(merchant, 'POST', `${base}/sample-data`);
  for (const type of ['refund', 'privacy', 'terms', 'shipping']) {
    const { version } = await merchantCall(merchant, 'GET', `${base}/policies/${type}`);
    const body = { bodyHtml: '<p>Ask us.</p>' };
    await merchantCall(merchant, 'PUT', `${base}/policies/${type}`, body, Number(version));
  }
  await page.goto(`${ADMIN_URL}/stores/${store.id}`);
  await expect(page.getByRole('heading', { name: 'Set up your store' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Launch store' }).click();
  await expect(page.getByText('Lanterns is open', { exact: true })).toBeVisible();
  const stranger = await (await browser.newContext()).newPage();
  await expect(async () => {
    await stranger.goto(free('/'));
    await expect(stranger).toHaveURL(free('/'), { timeout: 1_000 });
  }).toPass({ timeout: 45_000 });

  // Its own domain: the records, the worker's look, and the other address leading there.
  const own = `www.${name}.localhost`;
  await page.goto(`${ADMIN_URL}/stores/${store.id}/online-store/domains`);
  await page.getByRole('textbox', { name: 'Domain' }).fill(own);
  await page.getByRole('button', { name: 'Add domain' }).click();
  const card = page.getByRole('article', { name: own });
  await expect(card.getByText('Connected', { exact: true })).toBeVisible({ timeout: 90_000 });
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Make primary' }).click();
  await expect(card.getByText('Primary', { exact: true })).toBeVisible();
  await expect(async () => {
    await stranger.goto(free('/collections?sort=title'));
    await expect(stranger).toHaveURL(`http://${own}:${STORES_PORT}/collections?sort=title`, {
      timeout: 1_000,
    });
  }).toPass({ timeout: 45_000 });
  await expect(stranger.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `http://${own}:${STORES_PORT}/collections`,
  );
});
