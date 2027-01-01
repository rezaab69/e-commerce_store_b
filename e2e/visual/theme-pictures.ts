// Takes the pictures of the themes that the platform's site shows (P7-WP9), from their demos:
// `pnpm --filter @sb/e2e theme-pictures`, with `pnpm dev` running, after a theme's look changed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { STORES_PORT, THEMES } from '../support/urls.ts';

/** The site shows them, and the admin beside the theme in use. */
const FOLDERS = ['web', 'admin'].map((app) =>
  fileURLToPath(new URL(`../../apps/${app}/public/themes/`, import.meta.url)),
);
const SIZE = { width: 1200, height: 825 };

for (const folder of FOLDERS) mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: SIZE });
const painter = await browser.newPage();
for (const { slug } of THEMES) {
  for (const locale of ['en', 'fa']) {
    const response = await page.goto(
      `http://stores.localhost:${STORES_PORT}/demo/${slug}/${locale}/default/index`,
      { waitUntil: 'networkidle' },
    );
    if (response?.status() !== 200)
      throw new Error(`The demo of ${slug} in ${locale} did not open`);
    const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
    // Playwright does not write WebP; the browser does.
    const webp = await painter.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')?.drawImage(image, 0, 0);
      return canvas.toDataURL('image/webp', 0.8);
    }, png);
    const picture = Buffer.from(webp.split(',')[1] ?? '', 'base64');
    for (const folder of FOLDERS) writeFileSync(`${folder}${slug}-${locale}.webp`, picture);
    process.stdout.write(`${slug}-${locale}.webp\n`);
  }
}
await browser.close();
