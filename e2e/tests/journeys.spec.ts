// Journeys J1 and J7 (testing strategy §6; UX §9), on each viewport. They run as one serial flow:
// the merchant who signs up in J1 invites the staff member of J7. Sharing the account keeps the
// sign-ins within the Auth API's limit of 5 a minute per IP and action (API design §8).
import { type Browser, expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { emailedLink } from '../support/mail.ts';
import { ADMIN_URL } from '../support/urls.ts';

const PASSWORD = 'lamps and candles 2026';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** A fresh address per run and viewport; `.test` never delivers outside Mailpit. */
function address(who: string, project: string): string {
  return `${who}-${project}-${RUN}@example.test`;
}

async function signIn(page: Page, email: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The main navigation: in the drawer on a narrow screen, beside the page on a wide one. */
async function openNavigation(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    return page.getByRole('dialog').getByRole('navigation', { name: 'Main' });
  }
  return page.getByRole('navigation', { name: 'Main' });
}

async function newPage(browser: Browser, isMobile: boolean): Promise<Page> {
  const viewport = isMobile ? { width: 412, height: 839 } : { width: 1280, height: 720 };
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  return context.newPage();
}

test.describe.serial('journeys', () => {
  // Each journey crosses many screens, waits for emails from the worker and checks every screen
  // with axe, which outlasts the default 30 seconds of a test against development servers.
  test.slow();

  let owner: Page;
  let storeUrl = '';

  test.afterAll(async () => {
    await owner.context().close();
  });

  test('J1: sign up, verify the email, create a store, reach the admin home', async ({
    browser,
    isMobile,
  }, info) => {
    owner = await newPage(browser, isMobile);
    const page = owner;
    const email = address('owner', info.project.name);

    // A visitor is sent to sign in, and from there to sign up.
    await page.goto(ADMIN_URL);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await page.getByRole('link', { name: 'Create one' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your account' }),
    ).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel('Your name').fill('Ada Lovelace');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expectAccessible(page);

    // The emailed link verifies the address.
    await page.goto(await emailedLink(email, '/verify-email'));
    await expect(page.getByRole('heading', { name: 'Email address verified' })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Continue to sign in' }).click();
    await expect(
      page.getByText('Your email address is verified. Sign in to continue.'),
    ).toBeVisible();
    await signIn(page, email);

    // Without a store, the admin opens the wizard.
    await expect(page.getByRole('heading', { level: 1, name: 'Create a store' })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel('Store name').fill(`Northwind ${info.project.name}`);
    await page.getByRole('button', { name: 'Continue' }).click();
    const handle = page.getByLabel('Store address');
    await expect(handle).toHaveValue(new RegExp(`^northwind-${info.project.name}`));
    // A handle unique to this run.
    await handle.fill(`nw-${info.project.name}-${RUN}`);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('combobox', { name: 'Country' }).click();
    await page.getByRole('option', { name: 'Germany', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Currency' })).toContainText('EUR');
    await page.getByRole('combobox', { name: 'Time zone' }).click();
    await page.getByRole('option', { name: 'Europe/Berlin' }).click();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Create store' }).click();

    // The admin home of the new store.
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expect(page.getByText('Welcome, Ada Lovelace.')).toBeVisible();
    await expect(page.getByText('Trial', { exact: true })).toBeVisible();
    await expectAccessible(page);
    storeUrl = new URL(page.url()).pathname;
    expect(storeUrl).toMatch(/^\/stores\/store_[0-9a-z]{26}$/);

    // The user menu shows the API's version, read through the typed client.
    await page.getByRole('button', { name: 'Account of Ada Lovelace' }).click();
    await expect(page.getByText(/^Version \d+\.\d+\.\d+/)).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('J1: the admin shell lays out right to left', async ({ isMobile }) => {
    const page = owner;
    await page.getByRole('combobox', { name: 'Language and direction' }).click();
    await page.getByRole('option', { name: /Pseudo-Bidi/ }).click();

    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('‮Home‬');
    if (!isMobile) {
      // The navigation sits at the inline start, which is now the right-hand side.
      const navigation = await page.getByRole('navigation', { name: /Main/ }).boundingBox();
      const main = await page.getByRole('main').boundingBox();
      expect(navigation?.x).toBeGreaterThan(main?.x ?? Number.POSITIVE_INFINITY);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath('admin-shell-rtl.png'), fullPage: true });

    await page.getByRole('combobox', { name: /Language and direction|‮/ }).click();
    await page.getByRole('option', { name: 'English', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });

  test('J7: invite staff with a restricted role; the invitee sees only permitted areas', async ({
    browser,
    isMobile,
  }, info) => {
    const page = owner;
    const email = address('analyst', info.project.name);

    // Settings → Staff & permissions → invite with the Analyst role.
    const navigation = await openNavigation(page, isMobile);
    await navigation.getByRole('link', { name: 'Staff & permissions' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Staff & permissions' }),
    ).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Invite staff' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByRole('combobox', { name: 'Role' }).click();
    await page.getByRole('option', { name: 'Analyst' }).click();
    await expectAccessible(page);
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(
      page.getByText(`An invitation was sent to ${email}`, { exact: true }),
    ).toBeVisible();
    // Exact: the row's actions are named after the address too ("Resend invitation to …").
    await expect(page.getByRole('cell', { name: email, exact: true })).toBeVisible();

    // The invitee opens the emailed link in their own browser and creates their account.
    const invitee = await newPage(browser, isMobile);
    await invitee.goto(await emailedLink(email, '/accept-invitation'));
    await expect(invitee.getByRole('heading', { name: /^Join Northwind/ })).toBeVisible();
    await expect(invitee.getByText(/as Analyst \(read-only\)\.$/)).toBeVisible();
    await expectAccessible(invitee);
    await invitee.getByLabel('Your name').fill('Grace Hopper');
    await invitee.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await invitee.getByRole('button', { name: 'Create account and join' }).click();
    await expect(
      invitee.getByText('Your account is ready. Sign in to open the store.'),
    ).toBeVisible();
    await expect(invitee.getByLabel('Email')).toHaveValue(email);
    await signIn(invitee, email);

    // The store opens with only what the Analyst role permits.
    await expect(invitee.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    expect(new URL(invitee.url()).pathname).toBe(storeUrl);
    await expect(invitee.getByText('Nothing to do here yet')).toBeVisible();
    const restricted = await openNavigation(invitee, isMobile);
    // The Analyst reads everything (API design §5): the general settings, but not the staff.
    await expect(restricted.getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(restricted.getByRole('link', { name: 'General' })).toBeVisible();
    await expect(restricted.getByRole('link', { name: 'Staff & permissions' })).toHaveCount(0);
    await expectAccessible(invitee);
    if (isMobile) await invitee.getByRole('button', { name: 'Close navigation' }).click();

    // An address outside the role shows no access, not the page.
    await invitee.goto(`${ADMIN_URL}${storeUrl}/settings/staff`);
    await expect(
      invitee.getByRole('heading', { name: 'You don’t have access to this page' }),
    ).toBeVisible();
    await expectAccessible(invitee);
    await invitee.context().close();

    // The owner sees the new member.
    await page.reload();
    // The name's cell, not the actions named after the member ("Change role of Grace Hopper").
    await expect(page.getByRole('cell', { name: /^Grace Hopper/ })).toBeVisible();
  });
});
