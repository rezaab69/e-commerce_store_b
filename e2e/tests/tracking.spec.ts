// P6-WP4 and P6-WP5 Verify, in a browser: where the law asks for consent first, no request that is
// not necessary leaves a page before the visitor agreed, and none after they refused; elsewhere the
// store counts at once. What a shopper buys is told to the pixels without the address of their order,
// and the dashboard shows the sales the orders have. Requests to the services end in this test.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  type CreatedProduct,
  createProduct,
  createStore,
  type Merchant,
  merchantCall,
  openForBusiness,
  signedUpMerchant,
} from '../support/merchant.ts';
import { ADMIN_URL, storeUrl } from '../support/urls.ts';

// Handles must be new on every run against the same database; nothing under test reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);
/** A development server compiles a page on its first use. */
const FIRST = { timeout: 30_000 };
const SERVICES = /googletagmanager\.com|google-analytics\.com|facebook\.(?:net|com)/;

interface Watched {
  readonly page: Page;
  /** Requests to the services, whose scripts are never answered. */
  readonly services: string[];
  /** What the page told the store about the visit. */
  readonly visits: string[];
}

async function watched(context: BrowserContext): Promise<Watched> {
  const services: string[] = [];
  const visits: string[] = [];
  await context.route(SERVICES, async (route) => {
    services.push(route.request().url());
    await route.abort();
  });
  context.on('request', (request) => {
    if (new URL(request.url()).pathname === '/visit') visits.push(request.postData() ?? '');
  });
  return { page: await context.newPage(), services, visits };
}

test.describe.serial('tracking and consent', () => {
  test.slow();

  let handle = '';
  let storeId = '';
  let merchant: Merchant = { cookie: '', organizationId: '' };
  let mug: CreatedProduct = { id: '', handle: '', variants: {} };

  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    merchant = await signedUpMerchant(`tracking-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Saffron House',
      handle: `tracking-${project}-${RUN}`,
      defaultLocale: 'en',
      countryCode: 'IR',
      currencyCode: 'IRR',
    });
    handle = store.handle;
    storeId = store.id;
    await openForBusiness(merchant, store.id);
    mug = await createProduct(merchant, store.id, {
      title: 'Stoneware mug',
      vendor: 'Kiln',
      productType: 'Mug',
      tags: [],
      price: 400_000_00,
    });
    const path = `/admin/v1/stores/${store.id}/settings/tracking`;
    const { version } = await merchantCall(merchant, 'GET', path);
    const pixels = { googleAnalyticsId: 'G-TEST1234', metaPixelId: '123456789012' };
    await merchantCall(merchant, 'PATCH', path, pixels, Number(version));
  });

  test('in an opt-in region nothing runs before consent', async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: 'Europe/Berlin' });
    const { page, services, visits } = await watched(context);
    await page.goto(storeUrl(handle, '/?utm_source=news'));
    const question = page.getByRole('dialog', { name: 'Your privacy' });
    await expect(question).toBeVisible(FIRST);
    await expectAccessible(page);
    // At the page's end the footer stands above the question, which may stay unanswered.
    await page.getByRole('button', { name: 'Privacy choices' }).click({ trial: true });
    await page.goto(storeUrl(handle, `/products/${mug.handle}`));
    await expect(question).toBeVisible(FIRST);
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.locator('.cart-line')).toBeVisible(FIRST);
    await page.waitForLoadState('networkidle');
    expect(services).toEqual([]);
    expect(visits).toEqual([]);
    const names = (await context.cookies()).map(({ name }) => name);
    expect(names.filter((name) => !name.endsWith('sb_cart'))).toEqual([]);

    // Refused, it stays silent on every later page.
    await page.goto(storeUrl(handle));
    await question.getByRole('button', { name: 'Refuse all' }).click(FIRST);
    await expect(question).toBeHidden();
    await page.goto(storeUrl(handle, `/products/${mug.handle}`));
    await page.waitForLoadState('networkidle');
    expect(services).toEqual([]);
    expect(visits).toEqual([]);

    // The visitor changes their mind, and only then is anything measured.
    await page.getByRole('button', { name: 'Privacy choices' }).click();
    await question.getByLabel(/Statistics/).check();
    await expectAccessible(page);
    await question.getByRole('button', { name: 'Save my choice' }).click();
    await expect.poll(() => services.length).toBeGreaterThan(0);
    expect(services.every((url) => url.includes('googletagmanager.com'))).toBe(true);
    expect(visits).toHaveLength(1);
    await context.close();
  });

  test('elsewhere a purchase is told to the pixels, but never where the order is', async ({
    browser,
  }) => {
    const context = await browser.newContext({ timezoneId: 'Asia/Tehran' });
    const { page, services, visits } = await watched(context);
    await page.goto(storeUrl(handle, `/products/${mug.handle}?utm_source=instagram`));
    await expect.poll(() => services.length, FIRST).toBe(2);
    await expect(page.getByRole('dialog', { name: 'Your privacy' })).toHaveCount(0);
    expect(visits.map((body) => JSON.parse(body) as unknown)).toMatchObject([
      { type: 'product_view', productId: mug.id, campaign: { source: 'instagram' } },
    ]);
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.locator('.cart-line')).toBeVisible(FIRST);
    await page.goto(storeUrl(handle, '/checkout'));
    await page.getByLabel('Email', { exact: true }).fill('ada@example.test', FIRST);
    await page.getByLabel('Last name').first().fill('Lovelace');
    await page.getByLabel('City').first().fill('Tehran');
    await page.getByLabel('Address', { exact: true }).first().fill('12 Valiasr Street');
    const loaded = services.length;
    await page.getByRole('button', { name: 'Continue to shipping' }).click();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await page.getByRole('radio', { name: /Cash on delivery/ }).check();
    // The checkout itself runs no script of anybody else.
    expect(services).toHaveLength(loaded);
    await page.getByRole('button', { name: /^Place order/ }).click();
    await expect(page.getByRole('heading', { name: /^Order #/ })).toBeVisible(FIRST);
    const token = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    expect(token).not.toBe('');

    const pixels = () => page.frame({ url: /\/pixels$/ });
    await expect.poll(() => pixels() !== null, FIRST).toBe(true);
    const frame = pixels();
    const told = () =>
      frame?.evaluate(() =>
        (window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer?.map((entry) =>
          Array.from(entry),
        ),
      );
    await expect
      .poll(told, FIRST)
      .toContainEqual([
        'event',
        'purchase',
        expect.objectContaining({ currency: 'IRR', transaction_id: expect.stringMatching(/^#/) }),
      ]);
    const said = JSON.stringify([services, await told(), frame?.url()]);
    expect(said).not.toContain(token);
    expect(said).not.toContain('ada@');
    await expectAccessible(page);

    // Once: a reload has nothing more to tell.
    await page.reload();
    await expect(page.locator('iframe')).toHaveCount(0);
    await context.close();
  });

  test('the dashboard shows the sales the orders have (ANL-001)', async ({ context, page }) => {
    const [name = '', value = ''] = merchant.cookie.split('=');
    await context.addCookies([
      {
        name,
        value,
        domain: new URL(ADMIN_URL).hostname,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    const { data } = (await merchantCall(
      merchant,
      'GET',
      `/admin/v1/stores/${storeId}/orders`,
    )) as { data: { total: { amount: number } }[] };
    expect(data).toHaveLength(1);
    await page.goto(`${ADMIN_URL}/stores/${storeId}/analytics?days=7`);
    const figures = page.locator('dl');
    await expect(figures).toContainText('490,000', FIRST);
    expect(data[0]?.total.amount).toBe(490_000_00);
    await expect(page.getByRole('region', { name: 'Top products' })).toContainText('Stoneware mug');
    await expectAccessible(page);

    // Each day by key, and the same as a table.
    const chart = page.getByRole('region', { name: 'Sales by day' });
    await chart.getByRole('slider').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await expect(chart.getByRole('slider')).toHaveAttribute('aria-valuetext', /490,000/);
    await chart.getByText('Show as a table').click();
    await expect(chart.getByRole('row').last()).toContainText('490,000');

    await page.goto(`${ADMIN_URL}/stores/${storeId}/analytics/reports/sales_by_source?days=7`);
    await expect(page.getByRole('table')).toContainText('Instagram', FIRST);
    await expectAccessible(page);
  });
});
