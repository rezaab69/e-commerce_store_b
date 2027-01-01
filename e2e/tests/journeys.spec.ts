// Journeys J1, J2 and J7 (testing strategy §6; UX §9), on each viewport. They run as one serial
// flow: the merchant who signs up in J1 creates the product of J2 and invites the staff member of
// J7. Sharing the account keeps the sign-ins within the Auth API's limit of 5 a minute per IP and
// action (API design §8).
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { submitPastRateLimit } from '../support/auth-screens.ts';
import { emailedLink } from '../support/mail.ts';
import { ADMIN_URL, THEMES } from '../support/urls.ts';

const PASSWORD = 'lamps and candles 2026';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** A fresh address per run and viewport; `.test` never delivers outside Mailpit. */
function address(who: string, project: string): string {
  return `${who}-${project}-${RUN}@example.test`;
}

/** The legal documents, which come before everything else (DAT-003). */
async function acceptAgreements(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Before you go on' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('checkbox').click();
  await page.getByRole('button', { name: 'Accept and continue' }).click();
}

async function signIn(page: Page, email: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await submitPastRateLimit(
    page,
    page.getByRole('button', { name: 'Sign in', exact: true }),
    '/auth/v1/login',
  );
}

/** Text as the Pseudo-Bidi locale shows it: each word forced right to left on its own. */
function bidi(text: string): string {
  return text
    .split(' ')
    .map((word) => `\u202e${word}\u202c`)
    .join(' ');
}

/** The main navigation: in the drawer on a narrow screen, beside the page on a wide one. */
async function openNavigation(page: Page, isMobile: boolean, rtl = false) {
  if (isMobile) {
    await page
      .getByRole('button', { name: rtl ? bidi('Open navigation') : 'Open navigation' })
      .click();
    return page.getByRole('dialog').getByRole('navigation', { name: 'Main' });
  }
  return page.getByRole('navigation', { name: 'Main' });
}

/** Shows the pages of a section of the main navigation, unless they are in sight already. */
async function openSection(navigation: Locator, section: string, rtl = false) {
  const name = `Pages of ${section}`;
  const pages = navigation.getByRole('button', { name: rtl ? bidi(name) : name });
  if ((await pages.getAttribute('aria-expanded')) === 'false') await pages.click();
}

/** The settings are one entry of the navigation; each has a card, named first, on their page. */
async function openSettings(page: Page, navigation: Locator, link: string, rtl = false) {
  const text = (words: string) => (rtl ? bidi(words) : words);
  await navigation.getByRole('link', { name: text('Settings'), exact: true }).click();
  await settingsCard(page, text(link)).click();
}

const settingsCard = (page: Page, name: string): Locator =>
  page.getByRole('main').getByRole('link', { name: new RegExp(`^${RegExp.escape(name)}`, 'u') });

/** How far the page reaches beyond its width, which leaves out the place kept for the scroll bar. */
async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { scrollWidth } = document.documentElement;
    return scrollWidth - document.documentElement.getBoundingClientRect().width;
  });
}

/** The actions of a page that are in its menu rather than beside the title. */
const IN_MENU: ReadonlySet<string> = new Set(['All products']);

/** A small PNG; the worker inspects each upload as an image (MED-002). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** 24 euros as the admin writes amounts: no empty decimals, and the unit after the number. */
const PRICE = /^24\sEUR$/u;

/** A page, opened by a navigation link and, for an editor, then a link in the page. */
interface PageScreen {
  readonly section: string;
  readonly link: string;
  readonly then?: string;
  readonly heading: string;
}

/** A dialog, opened by a button of the page a navigation link opens. */
interface DialogScreen {
  readonly section: string;
  readonly link: string;
  readonly open: string;
  readonly dialog: string;
}

/**
 * The screens P2 and P3 add to the admin (P2.6.6, P2.7.5, P3.6.2, P3.6.4): the section and the
 * navigation link that open each, and the page's heading; the editors open from their lists, and the import
 * wizards and export dialogs from the buttons of their pages. Moving within the admin keeps the
 * chosen language, which the development switch holds in memory only.
 */
const CATALOG_SCREENS: readonly (PageScreen | DialogScreen)[] = [
  { section: 'Products', link: 'All products', heading: 'Products' },
  { section: 'Products', link: 'All products', then: 'Add product', heading: 'Add product' },
  { section: 'Products', link: 'Collections', heading: 'Collections' },
  { section: 'Products', link: 'Collections', then: 'Add collection', heading: 'Add collection' },
  { section: 'Products', link: 'Inventory', heading: 'Inventory' },
  { section: 'Content', link: 'Media library', heading: 'Media library' },
  { section: 'Settings', link: 'Locations', heading: 'Locations' },
  { section: 'Products', link: 'Imports & exports', heading: 'Imports & exports' },
  { section: 'Products', link: 'All products', open: 'Import', dialog: 'Import products' },
  { section: 'Products', link: 'All products', open: 'Export', dialog: 'Export products' },
  { section: 'Products', link: 'Inventory', open: 'Import', dialog: 'Import stock' },
  { section: 'Products', link: 'Inventory', open: 'Export', dialog: 'Export stock' },
  { section: 'Content', link: 'Menus', heading: 'Menus' },
  { section: 'Content', link: 'Menus', then: 'Add menu', heading: 'New menu' },
  { section: 'Online store', link: 'Themes', heading: 'Themes' },
];

/** The heading a screen shows: its page's, or its dialog's title. */
function titleOf(screen: PageScreen | DialogScreen): string {
  return 'dialog' in screen ? screen.dialog : screen.heading;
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
    await submitPastRateLimit(
      page,
      page.getByRole('button', { name: 'Create account' }),
      '/auth/v1/signup',
    );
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

    await acceptAgreements(page);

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

    // Its look: the catalog of themes, each to be seen with a sample store (P5.9.2).
    await expect(
      page.getByRole('heading', { level: 1, name: `Northwind ${info.project.name} is ready` }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Choose / })).toHaveCount(THEMES.length);
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Skip', exact: true }).click();

    // The admin home of the new store.
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expect(page.getByText('Welcome, Ada Lovelace.')).toBeVisible();
    await expect(page.getByText('Trial', { exact: true })).toBeVisible();
    await expectAccessible(page);
    storeUrl = new URL(page.url()).pathname;
    expect(storeUrl).toMatch(/^\/stores\/store_[0-9a-z]{26}$/);

    // The user menu does not name a version while the product has none.
    await page.getByRole('button', { name: 'Account of Ada Lovelace' }).click();
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
    await expect(page.getByText(/^Version 0\.0\.0/)).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('J1: the admin shell lays out right to left', async ({ isMobile }) => {
    const page = owner;
    await page.getByRole('combobox', { name: 'Language' }).click();
    await page.getByRole('option', { name: /Pseudo-Bidi/ }).click();

    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('‮Home‬');
    if (!isMobile) {
      // The navigation sits at the inline start, which is now the right-hand side.
      const navigation = await page.getByRole('navigation', { name: /Main/ }).boundingBox();
      const main = await page.getByRole('main').boundingBox();
      expect(navigation?.x).toBeGreaterThan(main?.x ?? Number.POSITIVE_INFINITY);
    }
    expect(await horizontalOverflow(page)).toBe(0);
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath('admin-shell-rtl.png'), fullPage: true });

    await page.getByRole('combobox', { name: /Language|‮/ }).click();
    await page.getByRole('option', { name: 'English', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });

  test('J2: create an active product with options, variants and images; it is in the list', async ({
    isMobile,
  }) => {
    const page = owner;
    const navigation = await openNavigation(page, isMobile);
    await openSection(navigation, 'Products');
    await navigation.getByRole('link', { name: 'All products' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible();
    await expect(page.getByText('Add your first product')).toBeVisible();
    await expectAccessible(page);

    // Details: the header's link; the empty state offers the same.
    await page.getByRole('link', { name: 'Add product' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Add product' })).toBeVisible();
    await page.getByLabel('Title', { exact: true }).fill('Paper lantern');
    await page
      .getByRole('textbox', { name: 'Description', exact: true })
      .fill('Folded from rice paper.');

    // Options: three sizes in four colors make twelve variants, one price and quantity for all.
    await page.getByRole('button', { name: 'Add options such as size or color' }).click();
    await page.getByLabel('Option 1 name').fill('Size');
    await page.getByLabel('Option 1 values').fill('S, M, L');
    await page.getByRole('button', { name: 'Add another option' }).click();
    await page.getByLabel('Option 2 name').fill('Color');
    await page.getByLabel('Option 2 values').fill('Red, Green, Blue, Black');
    await expect(page.getByRole('heading', { name: '12 variants' })).toBeVisible();
    await page.getByLabel('Price for every variant').fill('24.00');
    await page.getByRole('button', { name: 'Apply' }).first().click();
    await page.getByLabel('Quantity for every variant').fill('5');
    await page.getByRole('button', { name: 'Apply' }).nth(1).click();
    await expect(page.getByLabel('Price of L / Black')).toHaveValue('24.00');
    await expectAccessible(page);

    // Five images, uploaded in the picker; each joins the choice once the worker has inspected it.
    await page.getByRole('button', { name: 'Add images' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose images' });
    await picker.getByLabel('Upload images').setInputFiles(
      [1, 2, 3, 4, 5].map((n) => ({
        name: `lantern-${String(n)}.png`,
        mimeType: 'image/png',
        buffer: PNG,
      })),
    );
    await expect(picker.getByRole('list', { name: 'Uploads' }).getByText('Ready')).toHaveCount(5, {
      timeout: 30_000,
    });
    await expectAccessible(page);
    await picker.getByRole('button', { name: 'Use 5 images' }).click();
    await expect(page.getByRole('button', { name: 'Remove Image 5' })).toBeVisible();
    await expect(page.getByText('Featured', { exact: true })).toBeVisible();

    // Saved as active (UX §7), not as the draft a new product starts as.
    await page.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Active', exact: true }).click();
    await page.getByRole('button', { name: 'Create product' }).click();
    await expect(page.getByText('Product created', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Paper lantern' })).toBeVisible();
    // Stock was counted at the default location after the product was saved.
    await expect(page.getByLabel('Quantity on hand of S / Red')).toHaveValue('5');
    await expectAccessible(page);

    // The product is in the list, with its twelve variants and its price.
    // The editor's link back, not the navigation's.
    await page.getByRole('main').getByRole('link', { name: 'Products', exact: true }).click();
    const row = page.getByRole('row', { name: /Paper lantern/ });
    await expect(row).toBeVisible();
    // On a phone the row is a card, which leaves the number of variants to the product's page.
    if (!isMobile) {
      await expect(row.getByRole('cell', { name: '12', exact: true })).toBeVisible();
    }
    await expect(row.getByRole('cell', { name: PRICE })).toBeVisible();
    await expect(row.getByText('Active', { exact: true })).toBeVisible();
    await expectAccessible(page);
  });

  test('P2: export the products; import a product CSV, then again without duplicates', async ({
    isMobile,
  }) => {
    const page = owner;
    const toProducts = async () => {
      const navigation = await openNavigation(page, isMobile);
      await openSection(navigation, 'Products');
      await navigation.getByRole('link', { name: 'All products', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible();
    };
    const jobRow = (summary: string) => page.getByRole('row').filter({ hasText: summary });
    await toProducts();

    // The list has no filters, so the dialog exports every product without asking which.
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
    const exporting = page.getByRole('dialog', { name: 'Export products' });
    await expect(exporting).toBeVisible();
    await expectAccessible(page);
    await exporting.getByRole('button', { name: 'Export', exact: true }).click();

    // The job list follows the export until the worker has written its file.
    await expect(page.getByRole('heading', { level: 1, name: 'Imports & exports' })).toBeVisible();
    const exported = page.getByRole('row', { name: /Product export/ });
    await expect(exported.getByText('Done', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(exported.getByText('1 product', { exact: true })).toBeVisible();
    await expectAccessible(page);
    const href = await exported
      .getByRole('link', { name: 'Download the file of Product export' })
      .getAttribute('href');
    expect(href).not.toBeNull();
    const response = await page.request.get(href ?? '');
    expect(response.ok()).toBe(true);
    // A header, then a row per variant: J2's lantern in twelve variants, its handle first.
    const exportedText = (await response.body()).toString('utf8');
    const lines = exportedText.trimEnd().split(/\r?\n/u);
    expect(lines).toHaveLength(13);
    expect(lines[1]).toContain('Paper lantern');
    const handle = lines[1]?.split(',')[0] ?? '';
    expect(handle).not.toBe('');

    // The same product under a new handle and title is a new product, with the same images.
    const file = Buffer.from(
      exportedText.replaceAll(handle, 'paper-lamp').replaceAll('Paper lantern', 'Paper lamp'),
    );
    /** Opens the wizard from the button of the job list, or from the menu of the products. */
    const chooseFile = async (from: 'jobs' | 'products') => {
      const main = page.getByRole('main');
      if (from === 'products') {
        await main.getByRole('button', { name: 'More', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Import', exact: true }).click();
      } else {
        await main.getByRole('button', { name: 'Import', exact: true }).click();
      }
      const wizard = page.getByRole('dialog', { name: 'Import products' });
      await expect(wizard).toBeVisible();
      return wizard;
    };

    // The wizard asks for a file first, then checks it without changing anything.
    const importing = await chooseFile('jobs');
    await expectAccessible(page);
    await importing.getByRole('button', { name: 'Check file' }).click();
    await expect(importing.getByRole('alert')).toHaveText('Choose a file first.');
    await importing
      .getByLabel('CSV file')
      .setInputFiles({ name: 'lamps.csv', mimeType: 'text/csv', buffer: file });
    await importing.getByRole('button', { name: 'Check file' }).click();
    await expect(importing.getByText('Every row can be imported.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      importing.getByText('Would create 1 · would update 0 · 0 unchanged · 0 with problems'),
    ).toBeVisible();
    await expectAccessible(page);

    // The import itself runs in the background; the wizard hands over to the job list.
    await importing.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText('Import started', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Imports & exports' })).toBeVisible();
    await expect(
      page.getByRole('row', { name: /Product import/ }).filter({ hasText: 'Check only' }),
    ).toContainText('lamps.csv');
    await expect(
      jobRow('1 created · 0 updated · 0 unchanged · 0 with problems').getByText('Done', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 30_000 });
    await expectAccessible(page);

    // The product exists, with its twelve variants and its price.
    await toProducts();
    const lamp = page.getByRole('row', { name: /Paper lamp/ });
    await expect(lamp).toHaveCount(1);
    if (!isMobile) {
      await expect(lamp.getByRole('cell', { name: '12', exact: true })).toBeVisible();
    }
    await expect(lamp.getByRole('cell', { name: PRICE })).toBeVisible();

    // Importing the same file again, this time without the check, changes nothing.
    const again = await chooseFile('products');
    await again
      .getByLabel('CSV file')
      .setInputFiles({ name: 'lamps.csv', mimeType: 'text/csv', buffer: file });
    await again.getByRole('button', { name: 'Import without checking' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Imports & exports' })).toBeVisible();
    await expect(
      jobRow('0 created · 0 updated · 1 unchanged · 0 with problems').getByText('Done', {
        exact: true,
      }),
    ).toBeVisible({ timeout: 30_000 });
    await toProducts();
    await expect(page.getByRole('row', { name: /Paper lantern/ })).toHaveCount(1);
    await expect(page.getByRole('row', { name: /Paper lamp/ })).toHaveCount(1);
  });

  test('P2, P3: the admin screens pass axe, and lay out right to left', async ({ isMobile }) => {
    const page = owner;
    /** Opens the screen and waits for its heading, a page's or a dialog's. */
    const visit = async (screen: PageScreen | DialogScreen, rtl: boolean) => {
      const text = (words: string) => (rtl ? bidi(words) : words);
      const navigation = await openNavigation(page, isMobile, rtl);
      if (screen.section === 'Settings') {
        await openSettings(page, navigation, screen.link, rtl);
      } else {
        await openSection(navigation, screen.section, rtl);
        await navigation.getByRole('link', { name: text(screen.link), exact: true }).click();
      }
      if ('dialog' in screen) {
        const main = page.getByRole('main');
        if (IN_MENU.has(screen.link)) {
          await main.getByRole('button', { name: text('More'), exact: true }).click();
          await page.getByRole('menuitem', { name: text(screen.open), exact: true }).click();
        } else {
          await main.getByRole('button', { name: text(screen.open), exact: true }).click();
        }
        await expect(page.getByRole('dialog', { name: text(screen.dialog) })).toBeVisible();
        return;
      }
      if (screen.then !== undefined) {
        await page
          .getByRole('main')
          .getByRole('link', { name: text(screen.then), exact: true })
          .first()
          .click();
      }
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(text(screen.heading));
    };
    /** Closes a dialog the visit opened, so the navigation can be reached again. */
    const leave = async (screen: PageScreen | DialogScreen) => {
      if (!('dialog' in screen)) return;
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };

    for (const screen of CATALOG_SCREENS) {
      await visit(screen, false);
      await expectAccessible(page);
      await leave(screen);
    }

    await page.getByRole('combobox', { name: 'Language' }).click();
    await page.getByRole('option', { name: /Pseudo-Bidi/ }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    for (const screen of CATALOG_SCREENS) {
      await visit(screen, true);
      // Wide tables scroll inside their own container, never the page.
      expect(await horizontalOverflow(page)).toBe(0);
      await expectAccessible(page);
      await page.screenshot({
        path: test
          .info()
          .outputPath(`rtl-${titleOf(screen).toLowerCase().replaceAll(/\W+/gu, '-')}.png`),
        fullPage: true,
      });
      await leave(screen);
    }

    await page.getByRole('combobox', { name: bidi('Language') }).click();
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
    await openSettings(page, navigation, 'Staff & permissions');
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
    await submitPastRateLimit(
      invitee,
      invitee.getByRole('button', { name: 'Create account and join' }),
      '/auth/v1/invitations/accept',
    );
    await expect(
      invitee.getByText('Your account is ready. Sign in to open the store.'),
    ).toBeVisible();
    await expect(invitee.getByLabel('Email')).toHaveValue(email);
    await signIn(invitee, email);
    await acceptAgreements(invitee);

    // The store opens with only what the Analyst role permits.
    await expect(invitee.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    expect(new URL(invitee.url()).pathname).toBe(storeUrl);
    // The Analyst sees how far the setup is, and nothing to change it with.
    const guide = invitee.getByRole('region', { name: 'Set up your store' });
    await expect(guide.getByText('Take payments')).toBeVisible();
    await expect(guide.getByRole('link')).toHaveCount(0);
    await expect(guide.getByRole('button')).toHaveCount(0);
    const restricted = await openNavigation(invitee, isMobile);
    await expect(restricted.getByRole('link', { name: 'Home' })).toBeVisible();
    // The Analyst reads everything (API design §5): the general settings, but not the staff.
    await restricted.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(settingsCard(invitee, 'General')).toBeVisible();
    await expect(settingsCard(invitee, 'Staff & permissions')).toHaveCount(0);
    await expectAccessible(invitee);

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
