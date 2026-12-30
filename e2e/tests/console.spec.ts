// Journey J10 (P7-WP4 Verify): a member of the platform's staff signs in to the console with a
// second factor, finds a store, visits its admin with a reason, looks and changes nothing, and
// leaves. The merchant reads of the visit in their audit log; the platform's own log has it all.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { appCode } from '../support/authenticator.ts';
import { createStore, merchantCall, PASSWORD, signedUpMerchant } from '../support/merchant.ts';
import { platformStaff, type StaffMember } from '../support/platform.ts';
import { ADMIN_URL, CONSOLE_URL } from '../support/urls.ts';

// Addresses and handles must be new on every run.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run
const RUN = Date.now().toString(36);
const REASON = 'The menu does not open';

async function signInToConsole(page: Page, { email, secret }: StaffMember): Promise<void> {
  await page.goto(CONSOLE_URL);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sign in to the console' }),
  ).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Continue' }),
    '/platform/v1/session',
  );
  await page.getByLabel('Code').fill(appCode(secret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Figures' })).toBeVisible();
}

test('J10: support visits a store, and its merchant reads of it', async ({ page }, info) => {
  test.slow();
  const label = `${info.project.name}-${RUN}`;
  const merchant = await signedUpMerchant(`visited-${label}@example.test`);
  const store = await createStore(merchant, {
    name: `Visited Lamps ${label}`,
    handle: `visited-${label}`,
    defaultLocale: 'en',
  });
  const support = await platformStaff(`support-${label}@example.test`, 'support');

  await signInToConsole(page, support);
  await expectAccessible(page);

  // Find the store.
  await page.getByRole('link', { name: 'Stores' }).click();
  await page.getByRole('searchbox').fill(store.handle);
  await page.getByRole('button', { name: 'Search' }).click();
  await expectAccessible(page);
  await page.getByRole('link', { name: `Visited Lamps ${label}` }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'What it may do' })).toBeVisible();
  // Suspending is not for support.
  await expect(page.getByRole('button', { name: 'Suspend' })).toHaveCount(0);
  await expectAccessible(page);

  // Visit it, with a reason.
  await page.getByRole('button', { name: 'Visit the admin' }).click();
  const dialog = page.getByRole('dialog');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Visit the admin' }).click();
  await expect(dialog.getByText('Fill this in.')).toBeVisible();
  await dialog.getByLabel('Reason').fill(REASON);
  const opened = page.context().waitForEvent('page');
  await dialog.getByRole('button', { name: 'Visit the admin' }).click();
  const visit = await opened;

  // Look around; a change is refused.
  const banner = visit.getByRole('region', { name: 'Support visit' });
  // The admin's first page in a tab of its own: a development server takes its time.
  await expect(banner).toContainText('You can look, but not change anything.', { timeout: 30_000 });
  expect(visit.url()).toBe(`${ADMIN_URL}/stores/${store.id}`);
  await expectAccessible(visit);
  await visit.goto(`${ADMIN_URL}/stores/${store.id}/settings/general`);
  await visit.getByLabel('Store name').fill('Renamed by support');
  await visit.getByRole('button', { name: 'Save' }).click();
  await expect(visit.getByText('This visit only looks').first()).toBeVisible();
  await visit.goto(`${ADMIN_URL}/stores/${store.id}/settings/payments`);
  await expect(visit.getByRole('heading', { level: 1, name: /access/ })).toBeVisible();

  // Leave.
  await banner.getByRole('button', { name: 'End the visit' }).click();
  await expect(visit.getByRole('heading', { name: 'The visit has ended' })).toBeVisible();
  await visit.goto(`${ADMIN_URL}/stores/${store.id}`);
  await expect(visit.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

  // The merchant reads of it, with the reason and without a name.
  const settings = await merchantCall(merchant, 'GET', `/admin/v1/stores/${store.id}`);
  expect(settings.name).toBe(`Visited Lamps ${label}`);
  await visit.context().clearCookies({ name: '__Host-sb_session' });
  await visit.goto(`${ADMIN_URL}/sign-in`);
  await visit.getByLabel('Email').fill(`visited-${label}@example.test`);
  await visit.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(
    visit,
    visit.getByRole('button', { name: 'Sign in', exact: true }),
    '/auth/v1/login',
  );
  await expect(visit.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await visit.goto(`${ADMIN_URL}/stores/${store.id}/settings/audit-log`);
  await expect(visit.getByText(/Visit by StoreBuilder.s support/).first()).toBeVisible();
  const began = visit.getByRole('row', { name: /support: started/ });
  await began.getByText('Details').click();
  await expect(began.getByText(REASON)).toBeVisible();
  await expect(visit.getByText(support.email)).toHaveCount(0);
  await expectAccessible(visit);

  // The console's own list says that it is over.
  await page.getByRole('link', { name: 'Visits' }).click();
  const row = page.getByRole('row', { name: new RegExp(`Visited Lamps ${label}`) });
  await expect(row).toContainText(REASON);
  await expect(row.getByRole('button', { name: 'End' })).toHaveCount(0);
  await expectAccessible(page);
});

test('an administrator suspends a store with a reason, and finds it in the audit log', async ({
  page,
}, info) => {
  test.slow();
  const label = `${info.project.name}-${RUN}`;
  const merchant = await signedUpMerchant(`reported-${label}@example.test`);
  const store = await createStore(merchant, {
    name: `Reported Lamps ${label}`,
    handle: `reported-${label}`,
    defaultLocale: 'en',
  });
  const staff = await platformStaff(`trust-${label}@example.test`, 'admin');
  await signInToConsole(page, staff);

  await page.goto(`${CONSOLE_URL}/stores/${store.id}`);
  await page.getByRole('button', { name: 'Suspend' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason').fill('Copies of a brand');
  await dialog.getByRole('button', { name: 'Suspend' }).click();
  await expect(page.getByRole('button', { name: 'Reinstate' })).toBeVisible();

  for (const name of ['Abuse reports', 'Plans', 'Themes', 'Feature flags', 'Staff', 'Audit log']) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expectAccessible(page);
  }
  await page.getByRole('searchbox').fill(store.id);
  await page.getByRole('button', { name: 'Filter' }).click();
  const entry = page.getByRole('row', { name: /store\.suspended/ });
  await expect(entry).toContainText(staff.email);
  await expect(entry).toContainText('Copies of a brand');
  await expect(page.getByRole('row', { name: /store\.viewed/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sign in to the console' }),
  ).toBeVisible();
});
