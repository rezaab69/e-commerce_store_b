// Journey J9 (P7-WP2): a merchant compares the plans, pays for one on the bank's page, finds the
// invoice, and moves to a larger plan. The bank is the stand-in of `pnpm test-bank`.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

async function choose(page: Page, plan: string): Promise<void> {
  await page.getByRole('button', { name: `Choose the ${plan} plan` }).click();
  const dialog = page.getByRole('alertdialog', { name: `Choose the ${plan} plan?` });
  await expect(dialog.getByText('To pay now:')).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(
    page.getByRole('heading', { name: 'Test bank' }),
    'the API was started with BILLING_ZARINPAL_MERCHANT_ID, as in e2e/README.md',
  ).toBeVisible({ timeout: 30_000 });
}

/** The whole admin loads again, then asks the gateway about the payment. */
const BACK_FROM_THE_BANK = { timeout: 30_000 };

test('pays for a plan, changes it and finds the invoices', async ({ page, context }, info) => {
  test.slow();
  const project = info.project.name;
  const merchant = await signedUpMerchant(`billing-${project}-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Saffron House',
    handle: `billing-${project}-${RUN}`,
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

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/plan`);
  const current = page.getByRole('region', { name: 'Your plan' });
  // A development server compiles the admin's screen on its first use.
  await expect(current.getByText('Trial', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expectAccessible(page);

  // Turning back at the bank costs nothing, and the invoice still waits.
  await choose(page, 'Starter');
  await page.getByRole('link', { name: 'Decline' }).click();
  await expect(page.getByText('Nothing was paid')).toBeVisible();
  await page.getByRole('button', { name: 'Pay now' }).click();
  await page.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(page.getByText('Your payment has arrived')).toBeVisible(BACK_FROM_THE_BANK);
  await expect(current.getByText('Starter')).toBeVisible();
  await expect(current.getByText('Active', { exact: true })).toBeVisible();
  await expectAccessible(page);

  await choose(page, 'Growth');
  await page.getByRole('link', { name: 'Pay', exact: true }).click();
  await expect(page.getByText('Your payment has arrived')).toBeVisible(BACK_FROM_THE_BANK);
  await expect(current.getByText('Growth')).toBeVisible();

  const invoices = page.getByRole('region', { name: 'Invoices' });
  await expect(invoices.getByText('Paid', { exact: true })).toHaveCount(2);
  const download = page.waitForEvent('download');
  await invoices
    .getByRole('button', { name: /^Download invoice/ })
    .first()
    .click();
  expect((await download).suggestedFilename()).toMatch(/^SB-\d{4}-\d{6}\.pdf$/);
});
