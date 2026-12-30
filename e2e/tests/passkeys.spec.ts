// P8-WP7 Verify, in every browser engine (playwright.config.ts): a person adds a passkey to their
// account, signs in with it alone, and has no use for it once it is removed. Playwright's virtual
// authenticator stands for the device; what differs is what each browser has of WebAuthn.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { createStore, PASSWORD, signedUpMerchant } from '../support/merchant.ts';
import { carryCookies } from '../support/secure-cookies.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Addresses and handles must be new on every run.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run
const RUN = Date.now().toString(36);

async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
}

const signInWithPasskey = (page: Page): Promise<void> =>
  submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Sign in with a passkey' }),
    '/auth/v1/passkeys/sign-in',
  );

test('a passkey opens the account on its own, until it is removed', async ({
  browserName,
  context,
  page,
}, info) => {
  test.slow();
  const label = `${info.project.name}-${RUN}`;
  const email = `passkey-${label}@example.test`;
  await createStore(await signedUpMerchant(email), {
    name: 'Keyed Lamps',
    handle: `passkey-${label}`,
    defaultLocale: 'en',
  });
  if (browserName === 'webkit') await carryCookies(context);
  await context.credentials.install();

  await page.goto(`${ADMIN_URL}/sign-in`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Sign in', exact: true }),
    '/auth/v1/login',
  );
  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Account security' }).click();
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a passkey' });
  await dialog.getByLabel('Name').fill('Work laptop');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('The passkey was added', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove the passkey Work laptop' })).toBeVisible();
  await signOut(page);

  await signInWithPasskey(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Account security' }).click();
  await page.getByRole('button', { name: 'Remove the passkey Work laptop' }).click();
  await expect(page.getByText('The passkey was removed', { exact: true })).toBeVisible();
  await signOut(page);

  // The device still has it, and the account does not.
  await signInWithPasskey(page);
  await expect(page.getByText(/This passkey does not open an account here/)).toBeVisible();
  // An answer that `carryCookies` still holds when the browser closes would fail the test.
  await context.unrouteAll({ behavior: 'wait' });
});
