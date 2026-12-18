// P3.10.2: the JavaScript each template's page loads before it is ready, compressed as a server
// sends it, against its budget (NFR-PERF-06: the product page at most 170 KB gzip, merchant-added
// pixels apart; the other templates are held to the same). It counts every script the page fetches
// until the network is idle, not the data Next.js writes inline. The weights are written to
// `.quality/budgets.json` for the pipeline to keep.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { expect, test } from '@playwright/test';

import { storeUrl } from '../support/urls.ts';
import { QUALITY_DIR, readQualityStore, type TemplatePaths } from './store.ts';

/** First-load JavaScript per template, gzip bytes (NFR-PERF-06). */
const BUDGETS: Readonly<Record<keyof TemplatePaths, number>> = {
  index: 170_000,
  product: 170_000,
  collection: 170_000,
  'list-collections': 170_000,
  search: 170_000,
  cart: 170_000,
  '404': 170_000,
};

interface Weight {
  readonly template: string;
  readonly path: string;
  readonly gzipBytes: number;
  readonly budget: number;
  readonly scripts: readonly { readonly url: string; readonly gzipBytes: number }[];
}

const weights: Weight[] = [];

test.afterAll(() => {
  writeFileSync(`${QUALITY_DIR}budgets.json`, `${JSON.stringify(weights, null, 2)}\n`);
});

for (const [template, budget] of Object.entries(BUDGETS) as [keyof TemplatePaths, number][]) {
  test(`${template}: first-load JavaScript within ${String(budget / 1_000)} KB gzip`, async ({
    page,
  }) => {
    const { handle, paths } = readQualityStore();
    const path = paths[template];
    const scripts = new Map<string, Promise<number>>();
    page.on('response', (response) => {
      if (response.request().resourceType() !== 'script') return;
      scripts.set(
        response.url(),
        response.body().then((body) => gzipSync(body).byteLength),
      );
    });

    await page.goto(storeUrl(handle, path), { waitUntil: 'load' });
    await page.waitForLoadState('networkidle');

    const measured = await Promise.all(
      [...scripts].map(async ([url, size]) => ({
        url: new URL(url).pathname,
        gzipBytes: await size,
      })),
    );
    const gzipBytes = measured.reduce((sum, script) => sum + script.gzipBytes, 0);
    weights.push({ template, path, gzipBytes, budget, scripts: measured });
    test.info().annotations.push({
      type: 'weight',
      description: `${(gzipBytes / 1_000).toFixed(1)} KB gzip in ${String(measured.length)} scripts`,
    });
    expect(measured.length, 'scripts loaded').toBeGreaterThan(0);
    expect(gzipBytes, `${template} JavaScript, gzip bytes`).toBeLessThanOrEqual(budget);
  });
}
