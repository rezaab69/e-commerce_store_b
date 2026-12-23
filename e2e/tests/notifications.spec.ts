// P4-WP10: a merchant names the sender of the store's emails, looks at one of them and sends it to
// themselves. That each event sends exactly one email is
// apps/api/src/modules/notifications/notifications.int.test.ts.
import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { emailedSubjects } from '../support/mail.ts';
import { createStore, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
const FIRST = { timeout: 30_000 };

test('previews the store’s emails and sends one to oneself', async ({ page, context }, info) => {
  const email = `notify-${info.project.name}-${RUN}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Lantern Loft',
    handle: `notify-${info.project.name}-${RUN}`,
    defaultLocale: 'en',
    countryCode: 'DE',
    currencyCode: 'EUR',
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

  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/notifications`);
  await expect(page.getByLabel('Email me about new orders')).toBeChecked(FIRST);
  await page.getByLabel('Sender name').fill('The lantern people');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Preview: Order confirmation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Order confirmation' });
  await expect(dialog.getByText('The lantern people', { exact: true })).toBeVisible();
  const shown = dialog.frameLocator('iframe');
  await expect(shown.getByRole('heading', { name: 'Thank you for your order' })).toBeVisible();
  await expect(shown.getByText('Example lamp')).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Send test: Order confirmation' }).click();
  await expect(page.getByText(`The test is on its way to ${email}`).first()).toBeVisible();
  await expect.poll(() => emailedSubjects(email), FIRST).toContain('[Test] Order #1001 confirmed');
  await page.reload();
  const log = page.getByRole('table', { name: 'Sent emails' });
  await expect(log.getByText('[Test] Order #1001 confirmed')).toBeVisible(FIRST);
  await expect(log.getByText('Sent', { exact: true })).toBeVisible();
});
