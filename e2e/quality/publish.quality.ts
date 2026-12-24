// P5-WP4 Verify: what a merchant publishes, and an earlier version they restore and publish, is on
// the storefront within five seconds, through its caches, from the moment the API has answered.
import { expect, type Page, test } from '@playwright/test';

import {
  createStore,
  publishFirstRevision,
  publishTemplate,
  signedUpMerchant,
} from '../support/merchant.ts';
import { storeUrl } from '../support/urls.ts';

const VISIBLE_WITHIN = 5_000;
const HEADING = 'Poured by hand';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Reloads the page until the heading is there, or is not; how long it took, in ms. */
async function headingShown(page: Page, shown: boolean): Promise<number> {
  const started = performance.now();
  await expect(async () => {
    await page.reload();
    await expect(page.locator('main')).toBeVisible({ timeout: 500 });
    await expect(page.getByRole('heading', { name: HEADING })).toHaveCount(shown ? 1 : 0, {
      timeout: 500,
    });
  }).toPass({ timeout: VISIBLE_WITHIN, intervals: [250] });
  return Math.round(performance.now() - started);
}

test('shoppers see a publish, and a restored version, within five seconds', async ({ page }) => {
  // Signing up waits for the worker's email.
  test.setTimeout(120_000);
  const merchant = await signedUpMerchant(`publish-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Candle Corner',
    handle: `publish-${RUN}`,
    defaultLocale: 'en',
  });
  // Cached before anything changes.
  await page.goto(storeUrl(store.handle));
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByRole('heading', { name: HEADING })).toHaveCount(0);

  await publishTemplate(merchant, store.id, 'index', {
    schemaVersion: 1,
    sections: { story: { type: 'rich-text', settings: { heading: HEADING } } },
    order: ['story'],
  });
  const published = await headingShown(page, true);
  await publishFirstRevision(merchant, store.id);
  const restored = await headingShown(page, false);
  // eslint-disable-next-line no-console -- the measurement, for the job's log
  console.log(
    `Seen by shoppers after: publish ${String(published)} ms, restore ${String(restored)} ms`,
  );
});
