// P4-WP6: a merchant sets up how shoppers pay. What the API does with payments, credentials and
// notifications is proven by apps/api/src/modules/payments; the checkout uses the methods from
// P4-WP7.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
const MERCHANT_ID = '1344b5d4-0048-11e8-94db-005056a205be';

test('connects a test account and offers a bank transfer', async ({ page, context }, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`payments-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Saffron House',
    handle: `payments-${project}-${RUN}`,
    defaultLocale: 'en',
    countryCode: 'IR',
    currencyCode: 'IRR',
  });
  const [name = '', ...value] = merchant.cookie.split('=');
  await context.addCookies([
    {
      name,
      value: value.join('='),
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/payments`);
  // A development server compiles the admin's screen on its first use.
  await expect(page.getByText('No payment methods yet')).toBeVisible({ timeout: 30_000 });
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Connect Zarinpal' }).click();
  const gateway = page.getByRole('dialog', { name: 'Add Zarinpal' });
  await expect(gateway.getByText('This is a test account')).toBeVisible();
  await gateway.getByLabel('Merchant ID').fill(MERCHANT_ID);
  await expectAccessible(page);
  await gateway.getByRole('button', { name: 'Save payment method' }).click();
  await expect(page.getByText('Test mode is on')).toBeVisible();
  await expect(page.getByText('Merchant ID ends in 05be')).toBeVisible();

  await page.getByRole('button', { name: 'Add Bank transfer' }).click();
  const transfer = page.getByRole('dialog', { name: 'Add Bank transfer' });
  await transfer.getByLabel('Instructions').fill('Transfer to card 12, naming your order.');
  await transfer.getByRole('button', { name: 'Save payment method' }).click();
  await expect(page.getByRole('row')).toHaveCount(3);
  await expectAccessible(page);

  // The credential is nowhere in what the browser holds, also after a reload.
  await page.reload();
  await expect(page.getByText('Merchant ID ends in 05be')).toBeVisible();
  expect(await page.content()).not.toContain(MERCHANT_ID);

  await page.getByRole('button', { name: 'Turn off Pay online (Test)' }).click();
  await expect(page.getByText('Test mode is on')).toBeHidden();
});
