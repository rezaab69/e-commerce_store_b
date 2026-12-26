// P7-WP5 Verify, in the browser: an account gets a second factor, is then opened only with a code,
// and by a recovery code when the phone is gone; and the store's audit log says who did what.
import { createHmac } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { createStore, PASSWORD, signedUpMerchant } from '../support/merchant.ts';
import { ADMIN_URL } from '../support/urls.ts';

// Addresses and handles must be new on every run, and an authenticator app reads the clock.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, and the app's clock
const now = (): number => Date.now();
const RUN = now().toString(36);

const STEP_MS = 30_000;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** What an authenticator app shows for `secret`, `ahead` steps from now (RFC 6238). */
function appCode(secret: string, ahead = 0): string {
  const bits = Array.from(secret).map((letter) =>
    BASE32.indexOf(letter).toString(2).padStart(5, '0'),
  );
  const key = Buffer.from(
    (bits.join('').match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now() / STEP_MS) + ahead));
  const digest = createHmac('sha1', key).update(counter).digest();
  const number = digest.readUInt32BE((digest.at(-1) ?? 0) & 15) & 0x7f_ff_ff_ff;
  return String(number % 1_000_000).padStart(6, '0');
}

async function givePassword(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(page, page.getByRole('button', { name: 'Sign in' }), '/auth/v1/login');
}

async function giveCode(page: Page, code: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible();
  await page.getByLabel('Code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
}

test('an account with a second factor opens with its code, or a recovery code', async ({
  page,
}, info) => {
  test.slow();
  const label = `${info.project.name}-${RUN}`;
  const email = `security-${label}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Guarded Goods',
    handle: `security-${label}`,
    defaultLocale: 'en',
  });

  await page.goto(`${ADMIN_URL}/sign-in`);
  await givePassword(page, email);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  // Setting it up, right after the password: nothing more is asked.
  await page.getByRole('button', { name: /^Account of/ }).click();
  await page.getByRole('menuitem', { name: 'Account security' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account security' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Set up' }).click();
  const enrollment = page.getByRole('dialog', { name: 'Set up two-step sign-in' });
  await expect(enrollment.getByRole('img', { name: /QR code/ })).toBeVisible();
  await expectAccessible(page);
  const secret = ((await enrollment.locator('code').textContent()) ?? '').replaceAll(' ', '');
  await enrollment.getByLabel('Code from the app').fill(appCode(secret));
  await enrollment.getByRole('button', { name: 'Turn on' }).click();
  const kept = page.getByRole('dialog', { name: 'Keep these recovery codes' });
  await expect(kept.getByRole('listitem')).toHaveCount(10);
  const recoveryCode = (await kept.getByRole('listitem').first().textContent()) ?? '';
  await kept.getByRole('button', { name: 'I have stored them' }).click();
  await expect(page.getByText(/^On since/)).toBeVisible();
  await signOut(page);

  // The password alone opens nothing.
  await givePassword(page, email);
  await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible();
  await expectAccessible(page);
  await page.goto(`${ADMIN_URL}/stores/${store.id}`);
  await expect(page).toHaveURL(/\/sign-in/);

  // The app's next code: the one that set it up has been used.
  await givePassword(page, email);
  await giveCode(page, appCode(secret, 1));
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await signOut(page);

  // Without the phone, a recovery code opens the account once.
  await givePassword(page, email);
  await giveCode(page, recoveryCode);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await signOut(page);
  await givePassword(page, email);
  await giveCode(page, recoveryCode);
  await expect(page.getByText(/This code is wrong or was already used/)).toBeVisible();
});

test('the audit log says who did what', async ({ page, context }, info) => {
  test.slow();
  const label = `${info.project.name}-${RUN}`;
  const email = `audit-${label}@example.test`;
  const merchant = await signedUpMerchant(email);
  const store = await createStore(merchant, {
    name: 'Logged Lamps',
    handle: `audit-${label}`,
    defaultLocale: 'en',
  });
  const [name = '', value = ''] = merchant.cookie.split('=');
  await context.addCookies([
    { name, value, domain: new URL(ADMIN_URL).hostname, path: '/', secure: true, httpOnly: true },
  ]);
  await page.goto(`${ADMIN_URL}/stores/${store.id}/settings/audit-log`);
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  const created = page.getByRole('row').filter({ hasText: 'Store: created' });
  await expect(created).toContainText('Grace Hopper');
  await expectAccessible(page);
  await page.getByRole('combobox', { name: 'What' }).click();
  await page.getByRole('option', { name: 'Order', exact: true }).click();
  await expect(page.getByText('No entries match')).toBeVisible();
});
