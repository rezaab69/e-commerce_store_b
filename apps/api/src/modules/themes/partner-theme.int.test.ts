// The Verify of P8-WP4: a theme made with the public SDK only (the starter of `sb-theme init`)
// passes the check, is sent for review from a partner's development store with an API token of it,
// and runs on that store. The tool is run as a partner runs it, against the API over HTTP.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { createTheme, readThemeFolder, run, startDev, STARTER } from '@sb/theme-cli';
import type { ThemeManifest } from '@sb/theme-sdk/document';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { developmentStore, makePartner, submit, themeFiles } from '../../../test/partner-theme.ts';
import { shipTheme } from '../../../test/updatable-theme.ts';

const services = inject('testServices');

let harness: Harness;
let system: Pool;
let partner: Merchant;
let storeId: string;
let folder: string;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  partner = await harness.merchantWithStore('partner');
  await makePartner(harness, system, partner);
  storeId = await developmentStore(harness, partner);
  // Inside the tool's package, where the SDK and React are found as in a theme of its own.
  const tool = dirname(STARTER);
  mkdirSync(join(tool, '.scratch'), { recursive: true });
  folder = mkdtempSync(join(tool, '.scratch', 'verify-'));
  createTheme(folder, { slug: 'aurora', name: 'Aurora' });
}, 120_000);

beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true });
  await harness.close();
  await system.end();
});

const admin = async (method: string, path: string, body?: unknown) => {
  const reply = await harness.call(method, `/admin/v1/stores/${storeId}${path}`, {
    cookie: partner.cookie,
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
};

const submissions = async () => {
  const path = `/admin/v1/organizations/${partner.organizationId}/theme-submissions`;
  const reply = await harness.call('GET', path, { cookie: partner.cookie });
  return reply.body.data as { version: string; status: string; note: string | null }[];
};

const accept = (slug: string) =>
  system.query(
    `update platform.theme_submissions set status = 'accepted', note = 'Well done.', decided_at = now()
     where slug = $1 and status = 'waiting'`,
    [slug],
  );

describe('a partner’s theme', () => {
  it('is checked and sent with a token of the development store', async () => {
    const { secret } = await admin('POST', '/api-tokens', {
      name: 'sb-theme',
      permissions: ['themes:read', 'themes:write'],
    });
    const lines: string[] = [];
    const code = await run(['submit', folder, '--api', harness.url, '--store', storeId], {
      print: (line) => lines.push(line),
      fetch: globalThis.fetch,
      stopped: () => Promise.resolve(),
      env: { SB_API_TOKEN: String(secret) },
    });

    expect(code, lines.join('\n')).toBe(0);
    expect(lines).toEqual([
      'Aurora 1.0.0 passes the check.',
      expect.stringContaining('Sent Aurora 1.0.0') as string,
    ]);
    expect(await submissions()).toMatchObject([{ version: '1.0.0', status: 'waiting' }]);
  }, 60_000);

  it('is taken from development stores only, and once under one name', async () => {
    const elsewhere = await submit(harness, partner, partner.storeId, themeFiles('aurora'));
    expect(elsewhere.status).toBe(403);
    expect(elsewhere.body.meta).toMatchObject({ reason: 'development_store_required' });

    const rival = await harness.merchantWithStore('rival');
    await makePartner(harness, system, rival);
    const theirs = await developmentStore(harness, rival);
    for (const slug of ['aurora', 'base']) {
      const reply = await submit(harness, rival, theirs, themeFiles(slug));
      expect(reply.status, slug).toBe(409);
      expect(reply.body.meta).toMatchObject({ reason: 'theme_name_taken' });
    }
  });

  it('says what is wrong with its place, and stores nothing of it', async () => {
    const files = { ...themeFiles('aurora'), 'src/spy.ts': 'export const a = 1;\neval("a");\n' };
    const reply = await submit(harness, partner, storeId, files);

    expect(reply.status).toBe(422);
    expect(reply.body.errors).toMatchObject([{ path: 'src/spy.ts:2', code: 'global_not_allowed' }]);
    expect(await submissions()).toHaveLength(1);
  });

  it('replaces one that waits, and wants a higher version after one was accepted', async () => {
    expect((await submit(harness, partner, storeId, themeFiles('aurora'))).status).toBe(201);
    expect((await submissions()).map(({ status }) => status)).toEqual(['waiting', 'replaced']);

    await accept('aurora');
    const again = await submit(harness, partner, storeId, themeFiles('aurora'));
    expect(again.status).toBe(422);
    expect(again.body.errors).toMatchObject([{ code: 'version_not_raised' }]);
    const next = await submit(harness, partner, storeId, themeFiles('aurora', '1.1.0'));
    expect(next.status, next.text).toBe(201);
  });

  it('runs on the store: installed, published, and shown with the store’s products', async () => {
    const files = readThemeFolder(folder);
    const read = (path: string): unknown => JSON.parse(files[path] ?? '');
    const inFolder = (place: string) =>
      Object.fromEntries(
        Object.keys(files)
          .filter((path) => path.startsWith(`${place}/`))
          .map((path) => [path.slice(place.length + 1, -'.json'.length), read(path)]),
      );
    // What a release of the platform does with an accepted theme (`pnpm themes:import`).
    const themeId = await shipTheme(harness.api, [
      {
        slug: 'aurora',
        name: 'Aurora',
        author: 'Studio North',
        manifest: read('manifest.json') as ThemeManifest,
        templates: inFolder('templates'),
        locales: inFolder('locales') as never,
        defaultLocale: 'en',
      },
    ]);
    const instance = await admin('POST', '/themes', { themeId, name: 'Aurora' });
    await admin('POST', `/themes/${String(instance.id)}/publish`);
    const product = await admin('POST', '/products', {
      title: 'Handmade kettle',
      status: 'active',
      variants: [{ price: { amount: 4_250 } }],
    });
    const { key } = await admin('POST', '/publishable-keys', { name: 'Preview' });
    const publishableKey = String(key);

    const shown = await harness.call('GET', '/storefront/v1/theme', {
      headers: { [PUBLISHABLE_KEY_HEADER]: publishableKey },
    });
    expect(shown.status, shown.text).toBe(200);
    expect(shown.text).toContain('"aurora"');

    const lines: string[] = [];
    const preview = await startDev({
      folder,
      port: 0,
      store: { apiUrl: harness.url, publishableKey },
      print: (line) => lines.push(line),
    });
    try {
      const open = async (path: string) => {
        const response = await fetch(new URL(path, preview.url));
        return { status: response.status, html: await response.text() };
      };
      const page = await open(`/products/${String(product.handle)}`);
      expect(page.status, lines.join('\n')).toBe(200);
      expect(page.html).toContain('Handmade kettle');
      expect(page.html).toContain('€42.50');
      expect((await open('/')).html).toContain('Theme workshop');
      expect((await open('/products/none')).status).toBe(404);
      expect(lines).toEqual([]);
    } finally {
      await preview.close();
    }
  }, 60_000);
});
