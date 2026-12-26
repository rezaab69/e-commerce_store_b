// P6-WP3: the link of the email about a checkout that was left, in a browser that never saw the
// cart: it opens the checkout with what was in it and the code the email offered. Here the link
// carries the cart's own token, since a cart is only found abandoned after an hour at the earliest;
// the email, whom it reaches and the token it brings are apps/api/src/abandoned-checkouts.int.test.ts.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  createDiscountCode,
  createStore,
  openWithKey,
  signedUpMerchant,
} from '../support/merchant.ts';
import { API_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
const FIRST = { timeout: 30_000 };

test('the link of a recovery email brings the cart back', async ({ page, request }, info) => {
  const merchant = await signedUpMerchant(`recovery-${info.project.name}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `recovery-${info.project.name}-${RUN}`,
    defaultLocale: 'en',
    countryCode: 'DE',
    currencyCode: 'EUR',
  });
  const { key, variantId } = await openWithKey(merchant, store.id, 5);
  await createDiscountCode(merchant, store.id, 'COMEBACK');
  const headers = { 'x-publishable-key': key };
  const carts = `${API_URL}/storefront/v1/carts`;
  const created = await request.post(carts, {
    headers,
    data: { lines: [{ variantId, quantity: 2 }] },
  });
  const { id, token } = (await created.json()) as { id: string; token: string };
  await request.patch(`${carts}/${id}`, {
    headers: { ...headers, 'x-cart-token': token },
    data: { email: 'ada@example.com' },
  });

  await page.goto(storeUrl(store.handle, `/cart/restore/${id}/${token}?code=COMEBACK`));
  await expect(page).toHaveURL(storeUrl(store.handle, '/checkout'), FIRST);
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('ada@example.com');
  await expect(page.getByText('Limited lamp').first()).toBeAttached();
  await expect(page.getByText('COMEBACK').first()).toBeAttached();
  await expectAccessible(page);

  await page.goto(storeUrl(store.handle, `/cart/restore/${id}/${'x'.repeat(43)}`));
  await expect(page).toHaveURL(storeUrl(store.handle, '/cart'));
  // The browser keeps the cart it has.
  await expect(page.locator('.cart').getByText('Limited lamp').first()).toBeVisible(FIRST);
});
