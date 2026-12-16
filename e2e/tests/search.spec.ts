// P3-WP7 Verify: on a catalog made through the Admin API, a collection is filtered and sorted
// from its page, with the choices in the address; search tolerates a typo; predictive search
// works from the keyboard alone; and search engines are told which pages are views of others.
import { expect, type Page, test } from '@playwright/test';

import { expectAccessible } from '../support/accessibility.ts';
import {
  createCollection,
  createProduct,
  createStore,
  signedUpMerchant,
} from '../support/merchant.ts';
import { storeUrl } from '../support/urls.ts';

// Handles and addresses must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Opens the header's search: a disclosure, whose summary browsers expose with no role. */
async function openSearch(page: Page): Promise<void> {
  await page.locator('header').getByLabel('Search', { exact: true }).click();
}

/** The titles of the product cards on the page, in order. */
function cardTitles(page: Page) {
  return page.locator('.card__title');
}

test.describe.serial('storefront search and filtering', () => {
  // Signing up waits for the worker's email, the worker indexes the products, and development
  // servers compile each route on first use.
  test.slow();

  let handle = '';
  let collection = '';

  // Playwright reads the fixtures a hook asks for from its first parameter: here, none.
  // eslint-disable-next-line no-empty-pattern -- the pattern Playwright requires
  test.beforeAll(async ({}, info) => {
    const project = info.project.name;
    const merchant = await signedUpMerchant(`search-${project}-${RUN}@example.test`);
    const store = await createStore(merchant, {
      name: 'Lamp Works',
      handle: `srch-${project}-${RUN}`,
      defaultLocale: 'en',
    });
    handle = store.handle;
    const products = await Promise.all(
      [
        {
          title: 'Paper lantern',
          vendor: 'Washi Works',
          productType: 'Lantern',
          tags: ['paper'],
          price: 2_400,
          option: { name: 'Color', values: ['Red', 'Blue'] },
        },
        {
          title: 'Oak desk lamp',
          vendor: 'Lamp Works',
          productType: 'Lamp',
          tags: [],
          price: 8_900,
        },
        {
          title: 'Brass floor lamp',
          vendor: 'Lamp Works',
          productType: 'Lamp',
          tags: [],
          price: 15_900,
        },
        { title: 'Linen throw', vendor: 'Weavers', productType: 'Textile', tags: [], price: 6_400 },
      ].map((product) => createProduct(merchant, store.id, product)),
    );
    const created = await createCollection(
      merchant,
      store.id,
      'Everything',
      products.map(({ id }) => id),
    );
    collection = created.handle;
  });

  test('waits for the worker to index the catalog', async ({ page }) => {
    // The worker indexes changes within seconds (P2-WP5); until then search finds nothing. Search
    // answers are fresh for 30 s (`private, max-age=30`) and the storefront keeps them that long,
    // so an answer from before the indexing is served until it expires: wait for both.
    test.setTimeout(90_000);
    await expect(async () => {
      await page.goto(storeUrl(handle, '/search?q=lamp'));
      await expect(page.getByRole('status').filter({ hasText: 'results for' })).toHaveText(
        '2 results for “lamp”',
      );
    }).toPass({ timeout: 75_000 });
  });

  test('filters and sorts a collection, the choices in its address', async ({ page }) => {
    await page.goto(storeUrl(handle, `/collections/${collection}`));
    await expect(cardTitles(page)).toHaveCount(4);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      storeUrl(handle, `/collections/${collection}`),
    );
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

    const filters = page.locator('form.filters');
    await filters.locator('summary', { hasText: 'Filters' }).click();
    await filters.getByRole('checkbox', { name: 'Lamp Works (2)' }).check();
    await filters.getByLabel('Sort by').selectOption({ label: 'Price, high to low' });
    await filters.getByRole('button', { name: 'Apply' }).click();

    await expect(page).toHaveURL(/[?&]sort=-price/);
    await expect(page).toHaveURL(/[?&]vendor=Lamp\+Works/);
    await expect(cardTitles(page)).toHaveText(['Brass floor lamp', 'Oak desk lamp']);
    // A view of the collection: not indexed, the collection its canonical page.
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      storeUrl(handle, `/collections/${collection}`),
    );
    await expectAccessible(page);

    // Each filter applied is a link that removes it. Facets count what the other filters leave:
    // with Lamp Works chosen there is no color to offer, since only the lantern has colors.
    const applied = page.getByRole('navigation', { name: 'Active filters' });
    await expect(filters.getByRole('checkbox', { name: /^Red/ })).toHaveCount(0);
    await applied.getByRole('link', { name: 'Remove filter: Lamp Works' }).click();
    await expect(cardTitles(page)).toHaveText([
      'Brass floor lamp',
      'Oak desk lamp',
      'Linen throw',
      'Paper lantern',
    ]);

    // An option and a price bound.
    await filters.locator('summary', { hasText: 'Filters' }).click();
    await filters.getByRole('checkbox', { name: 'Red (1)' }).check();
    await filters.getByLabel('From').fill('20');
    await filters.getByRole('button', { name: 'Apply' }).click();
    await expect(cardTitles(page)).toHaveText(['Paper lantern']);
    await applied.getByRole('link', { name: 'Remove filter: Color: Red' }).click();
    await expect(page).toHaveURL(/[?&]minPrice=20\.00/);
    await expect(cardTitles(page)).toHaveCount(4);
    await applied.getByRole('link', { name: 'Clear all' }).click();
    await expect(page).toHaveURL(new RegExp(`/collections/${collection}\\?sort=-price$`));
    await expect(cardTitles(page)).toHaveCount(4);
  });

  test('searches with a typo, and narrows the results', async ({ page }) => {
    await page.goto(storeUrl(handle, '/search?q=lantren'));

    await expect(page.getByRole('status').filter({ hasText: 'for' })).toHaveText(
      '1 result for “lantren”',
    );
    await expect(cardTitles(page)).toHaveText(['Paper lantern']);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');

    await page.goto(storeUrl(handle, '/search?q=lamp&sort=price'));
    await expect(cardTitles(page)).toHaveText(['Oak desk lamp', 'Brass floor lamp']);
    await expectAccessible(page);
    await page.goto(storeUrl(handle, '/search?q=zeppelin'));
    await expect(page.getByText('No products match “zeppelin”.')).toBeVisible();
  });

  test('suggests as one types, and opens a suggestion from the keyboard', async ({ page }) => {
    await page.goto(storeUrl(handle, '/'));
    await openSearch(page);
    const field = page.locator('header').getByRole('combobox', { name: 'Search the store' });

    await field.fill('desk');
    const list = page.locator('header').getByRole('listbox', { name: 'Suggestions' });
    await expect(list.getByRole('option', { name: /Oak desk lamp/ })).toBeVisible();
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expectAccessible(page);

    await field.press('ArrowDown');
    await expect(list.getByRole('option', { name: /Oak desk lamp/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await field.press('Enter');
    await expect(page).toHaveURL(storeUrl(handle, '/products/oak-desk-lamp'));
    await expect(page.getByRole('heading', { level: 1, name: 'Oak desk lamp' })).toBeVisible();

    // Escape closes the list; without a choice, Enter searches.
    await openSearch(page);
    await field.fill('lamp');
    await expect(list.getByRole('option').first()).toBeVisible();
    await field.press('Escape');
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await field.press('Enter');
    await expect(page).toHaveURL(storeUrl(handle, '/search?q=lamp'));
  });
});
