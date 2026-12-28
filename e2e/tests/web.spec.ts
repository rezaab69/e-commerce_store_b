import { expect, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import { ADMIN_URL, WEB_URL } from '../support/urls.ts';

// P7.9.1 and P7.9.3: the platform's own site, in both languages.
test.describe('the platform’s site', () => {
  test.slow();

  for (const { locale, prefix, dir } of [
    { locale: 'en', prefix: '', dir: 'ltr' },
    { locale: 'fa', prefix: '/fa', dir: 'rtl' },
  ]) {
    test(`every kind of page passes axe in ${locale}`, async ({ page }) => {
      for (const path of [
        '/',
        '/features',
        '/pricing',
        '/themes',
        '/help',
        '/help/products',
        '/developers',
        '/developers/getting-started',
        '/developers/reference/admin',
        '/developers/reference/admin/updateProduct',
        '/legal/terms',
      ]) {
        const response = await page.goto(
          `${WEB_URL}${prefix}${path === '/' && prefix !== '' ? '' : path}`,
        );
        expect(response?.status(), path).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await expectAccessible(page);
      }
    });
  }

  test('leads from the prices to signing up', async ({ page }) => {
    await page.goto(`${WEB_URL}/pricing`);
    await expect(page.getByRole('heading', { level: 2 })).not.toHaveCount(0);
    await page.getByRole('main').getByRole('link', { name: 'Start free' }).first().click();
    await expect(page).toHaveURL(`${ADMIN_URL}/sign-up`);
  });

  test('sets no cookie', async ({ page, context }) => {
    await page.goto(WEB_URL);
    expect(await context.cookies(WEB_URL)).toEqual([]);
  });

  test('finds an article, and says so when there is no such page', async ({ page }) => {
    await page.goto(`${WEB_URL}/help`);
    await page.getByRole('searchbox').fill('refund');
    await page
      .getByRole('link', { name: /refund/i })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/refund/i);
    const missing = await page.goto(`${WEB_URL}/help/no-such-article`);
    expect(missing?.status()).toBe(404);
  });

  // P8.1.2: what a developer needs, from the foot of any page.
  test('leads a developer to an operation and the document behind it', async ({
    page,
    request,
  }) => {
    await page.goto(WEB_URL);
    await page.getByRole('contentinfo').getByRole('link', { name: 'Developers' }).click();
    await page.getByRole('link', { name: 'Admin API' }).click();
    await page.getByRole('link', { name: 'Create a product' }).click();
    await expect(page.getByText('products:write')).toBeVisible();
    const document = await request.get(`${WEB_URL}/developers-openapi/admin`);
    expect(await document.json()).toMatchObject({
      openapi: expect.stringMatching(/^3\.1\./),
      paths: { '/admin/v1/stores/{storeId}/products': {} },
    });
  });
});
