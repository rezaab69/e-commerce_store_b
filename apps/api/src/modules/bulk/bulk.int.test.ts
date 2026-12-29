// Imports and exports end to end (P2-WP7 Verify): HTTP into the API, the file put straight into
// object storage with the pre-signed URL, the job run by the worker through the catalog, media
// and inventory modules, and the result and error files downloaded with their pre-signed links,
// with PostgreSQL, Valkey and RustFS in containers. Tables are read as the system role.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

interface Download {
  readonly url: string;
  readonly filename: string;
}

interface JobBody {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly dryRun: boolean;
  readonly source: string | null;
  readonly progress: { readonly current: number; readonly total: number | null };
  readonly summary: {
    readonly created: number;
    readonly updated: number;
    readonly unchanged: number;
    readonly failed: number;
  };
  readonly issueCount: number;
  readonly failureReason: string | null;
  readonly result: Download | null;
  readonly errorReport: Download | null;
}

interface CreatedBody {
  readonly job: JobBody;
  readonly upload: {
    readonly method: string;
    readonly url: string;
    readonly headers: Record<string, string>;
  } | null;
}

const { database } = inject('testServices');

/** How often a test asks for a job until it has ended. */
const POLL_MS = 200;

/** P2-WP7 Verify: 1,000 products with 3,000 variants import in under two minutes. */
const LARGE_IMPORT_BUDGET_MS = 120_000;

let harness: Harness;
let system: Pool;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('bulk');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

function path(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/bulk-jobs${suffix}`;
}

async function create(body: Record<string, unknown>): Promise<CreatedBody> {
  const reply = await harness.call('POST', path(), {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body,
  });
  expect(reply.status, reply.text).toBe(201);
  return reply.body as unknown as CreatedBody;
}

/** The job once the worker has finished it. */
async function finished(id: string, timeoutMs = 60_000): Promise<JobBody> {
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS) {
    const reply = await harness.call('GET', path(`/${id}`), { cookie: merchant.cookie });
    expect(reply.status, reply.text).toBe(200);
    const job = reply.body as unknown as JobBody;
    if (['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
    await sleep(POLL_MS);
  }
  throw new Error(`bulk job ${id} did not finish`);
}

/** An import as the admin makes it: the job, the PUT a browser makes, the start, the wait. */
async function importFile(
  kind: 'product_import' | 'inventory_import' | 'customer_import',
  csv: string,
  options: {
    readonly dryRun?: boolean;
    readonly timeoutMs?: number;
    /** Where the file comes from, and what its columns are. */
    readonly origin?: Readonly<Record<string, unknown>>;
  } = {},
): Promise<JobBody> {
  const bytes = new TextEncoder().encode(csv);
  const created = await create({
    kind,
    file: { filename: 'file.csv', byteSize: bytes.length },
    dryRun: options.dryRun ?? false,
    ...options.origin,
  });
  expect(created.job.status).toBe('awaiting_file');
  const upload = created.upload;
  if (upload === null) throw new Error('an import has an upload');
  const put = await fetch(upload.url, {
    method: upload.method,
    headers: upload.headers,
    body: bytes,
  });
  expect(put.status, await put.text()).toBe(200);
  const started = await harness.call('POST', path(`/${created.job.id}/start`), {
    cookie: merchant.cookie,
  });
  expect(started.status, started.text).toBe(202);
  return finished(created.job.id, options.timeoutMs);
}

async function downloaded(file: Download | null): Promise<string> {
  if (file === null) throw new Error('no file to download');
  const response = await fetch(file.url);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-disposition')).toContain(file.filename);
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
}

async function count(sql: string, ...params: unknown[]): Promise<number> {
  const { rows } = await system.query<{ count: string }>(sql, [merchant.storeUuid, ...params]);
  return Number(rows[0]?.count ?? 0);
}

function liveProducts(handlePrefix: string): Promise<number> {
  return count(
    'select count(*) from tenant.products where store_id = $1 and deleted_at is null and handle like $2',
    `${handlePrefix}%`,
  );
}

function liveVariants(handlePrefix: string): Promise<number> {
  return count(
    `select count(*) from tenant.product_variants v join tenant.products p
       on p.store_id = v.store_id and p.id = v.product_id
     where v.store_id = $1 and v.deleted_at is null and p.deleted_at is null and p.handle like $2`,
    `${handlePrefix}%`,
  );
}

const HEADER =
  'Handle,Title,Status,Vendor,Option1 Name,Option1 Value,Variant SKU,Variant Price,Image URLs';

describe('product imports (P2.7.2, P2.7.3)', () => {
  const csv = [
    HEADER,
    'lamp-a,Desk lamp,active,Lumen,Colour,Red,LAMP-A-RED,12.50,',
    'lamp-a,,,,,Blue,LAMP-A-BLUE,12.50,',
    'lamp-a,,,,,Green,LAMP-A-GREEN,13.00,',
    'lamp-b,Floor lamp,draft,Lumen,,,LAMP-B,40.00,',
    'lamp-c,Broken price,draft,,,,LAMP-C,twelve,',
    // The loopback and the cloud metadata address: refused by the hardened fetcher (security §6.5).
    'lamp-d,Private image,draft,,,,LAMP-D,5.00,http://127.0.0.1/lamp.png',
    'lamp-e,Metadata image,draft,,,,LAMP-E,5.00,http://169.254.169.254/latest/meta-data/',
  ].join('\r\n');

  it('imports the valid products and reports the rest with why', async () => {
    const job = await importFile('product_import', csv);

    expect(job).toMatchObject({
      status: 'succeeded',
      summary: { created: 2, updated: 0, unchanged: 0, failed: 3 },
      issueCount: 3,
    });
    expect(await liveProducts('lamp-')).toBe(2);
    expect(await liveVariants('lamp-')).toBe(4);
    const report = await downloaded(job.errorReport);
    expect(report.startsWith('﻿Line,Item,Column,Problem\r\n')).toBe(true);
    expect(report).toContain('lamp-c');
    expect(report).toContain('Variant Price');
    expect(report).toMatch(/lamp-d.*Image URLs/);
    expect(report).toMatch(/lamp-e.*Image URLs/);
  });

  it('creates no duplicates when the same file is imported again', async () => {
    const job = await importFile('product_import', csv);

    expect(job.summary).toEqual({ created: 0, updated: 0, unchanged: 2, failed: 3 });
    expect(await liveProducts('lamp-')).toBe(2);
    expect(await liveVariants('lamp-')).toBe(4);
  });

  it('updates by handle and SKU, and changes nothing in a dry run', async () => {
    const changed = [HEADER, 'lamp-b,Floor lamp,active,Lumen,,,LAMP-B,45.00,'].join('\r\n');

    const dry = await importFile('product_import', changed, { dryRun: true });
    expect(dry).toMatchObject({ status: 'succeeded', dryRun: true });
    expect(dry.summary).toEqual({ created: 0, updated: 1, unchanged: 0, failed: 0 });
    expect(
      await count(
        "select count(*) from tenant.products where store_id = $1 and handle = 'lamp-b' and status = 'draft'",
      ),
    ).toBe(1);

    const job = await importFile('product_import', changed);
    expect(job.summary).toEqual({ created: 0, updated: 1, unchanged: 0, failed: 0 });
    expect(
      await count(
        "select count(*) from tenant.products where store_id = $1 and handle = 'lamp-b' and status = 'active'",
      ),
    ).toBe(1);
    expect(await liveVariants('lamp-b')).toBe(1);
  });

  it('fails a file without a handle column as a whole', async () => {
    const job = await importFile('product_import', 'Title,Status\r\nLamp,draft\r\n');

    expect(job).toMatchObject({ status: 'failed', failureReason: 'invalid_header' });
  });
});

const exported = (name: string): string =>
  readFileSync(new URL(`./test-support/exports/${name}.csv`, import.meta.url), 'utf8');

describe('the exports of other platforms (P6-WP10)', () => {
  /** The store's quantities on hand, by SKU. */
  async function onHand(skus: readonly string[]): Promise<Record<string, number>> {
    const { rows } = await system.query<{ sku: string; on_hand: number }>(
      `select v.sku, l.on_hand from tenant.inventory_levels l join tenant.product_variants v
         on v.store_id = l.store_id and v.id = l.variant_id
       where l.store_id = $1 and v.sku = any($2) and l.on_hand > 0`,
      [merchant.storeUuid, skus],
    );
    return Object.fromEntries(rows.map(({ sku, on_hand: quantity }) => [sku, quantity]));
  }

  it('imports the products of Shopify, with their stock', async () => {
    // The images' addresses are nowhere: the columns are left out, as a merchant would.
    const origin = {
      source: 'shopify',
      columns: { 'Image Src': null, 'Variant Image': null },
    };
    const file = exported('shopify-products');
    const dry = await importFile('product_import', file, { origin, dryRun: true });
    expect(dry).toMatchObject({ source: 'shopify', summary: { created: 3, failed: 1 } });
    expect(await liveProducts('linen')).toBe(0);

    const job = await importFile('product_import', file, { origin });
    expect(job, await downloaded(job.errorReport)).toMatchObject({
      status: 'succeeded',
      summary: { created: 3, updated: 0, failed: 1 },
      result: null,
    });
    expect(await liveVariants('linen-shirt')).toBe(3);
    expect(await onHand(['LS-S-SA', 'LS-M-SA', 'LS-L-NA'])).toEqual({
      'LS-S-SA': 14,
      'LS-L-NA': 3,
    });
    const again = await importFile('product_import', file, { origin });
    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 3, failed: 1 });
  });

  it('imports the products of WooCommerce, whose redirects the store takes', async () => {
    const job = await importFile('product_import', exported('woocommerce-products'), {
      origin: { source: 'woocommerce', columns: { Images: null } },
    });
    const report = await downloaded(job.errorReport);
    // The mug of Shopify's file has this one's address: it is changed, and keeps its own stock.
    expect(job, report).toMatchObject({ summary: { created: 3, updated: 1, failed: 2 } });
    expect(report).toContain('Not carried over: a group of products.');
    expect(await liveVariants('café-t-shirt')).toBe(3);
    expect(await onHand(['tee-blue-s', 'tee-red', 'mug'])).toEqual({ 'tee-blue-s': 7 });

    const redirects = await downloaded(job.result);
    const taken = await harness.call(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/redirects/import`,
      {
        cookie: merchant.cookie,
        headers: { 'idempotency-key': randomUUID() },
        body: { csv: redirects },
      },
    );
    expect(taken.body, taken.text).toMatchObject({ created: 4, updated: 0, problems: [] });
  });

  it('imports customers with what they agreed to and where they live', async () => {
    const shopify = await importFile('customer_import', exported('shopify-customers'), {
      origin: { source: 'shopify' },
    });
    expect(shopify.summary).toEqual({ created: 2, updated: 0, unchanged: 0, failed: 1 });
    const woo = await importFile('customer_import', exported('woocommerce-customers'), {
      origin: { source: 'woocommerce' },
    });
    expect(woo, await downloaded(woo.errorReport)).toMatchObject({
      summary: { created: 2, failed: 0 },
    });
    expect(
      await count(
        `select count(*) from tenant.customer_addresses a join tenant.customers c
           on c.store_id = a.store_id and c.id = a.customer_id
         where a.store_id = $1 and c.email = 'mina@example.com'`,
      ),
    ).toBe(1);
  });

  it('refuses a mapping to a field that is none', async () => {
    const reply = await harness.call('POST', path(), {
      cookie: merchant.cookie,
      headers: { 'idempotency-key': randomUUID() },
      body: {
        kind: 'product_import',
        file: { filename: 'a.csv', byteSize: 10 },
        columns: { A: 'password' },
      },
    });
    expect(reply.status).toBe(422);
  });
});

describe('product exports (P2.7.4)', () => {
  it('exports the filtered products, and the export imports back unchanged', async () => {
    const created = await create({ kind: 'product_export', filters: { vendor: 'Lumen' } });
    const job = await finished(created.job.id);

    expect(job).toMatchObject({ status: 'succeeded', summary: { created: 2 } });
    const csv = await downloaded(job.result);
    expect(csv.startsWith('﻿Handle,Title,')).toBe(true);
    expect(csv).toContain('LAMP-A-BLUE');
    expect(csv).toContain('LAMP-B');
    expect(csv).not.toContain('lamp-c');

    const again = await importFile('product_import', csv.slice(1));
    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 2, failed: 0 });
  });
});

describe('product edits (P8.7.5)', () => {
  const priced = async (handle: string) => {
    const { rows } = await system.query<Record<string, unknown>>(
      `select p.status, p.vendor, v.price_amount::int as price, v.compare_at_amount::int as before
         from tenant.products p join tenant.product_variants v
           on v.store_id = p.store_id and v.product_id = p.id and v.deleted_at is null
        where p.store_id = $1 and p.handle = $2`,
      [merchant.storeUuid, handle],
    );
    return rows;
  };

  it('change what the filters find, once, and report what cannot be', async () => {
    await importFile(
      'product_import',
      [
        HEADER,
        'edit-a,Edit A,active,Editor,,,EDIT-A,20.00,',
        'edit-b,Edit B,active,Editor,,,EDIT-B,3.00,',
        'edit-c,Edit C,active,Somebody,,,EDIT-C,20.00,',
      ].join('\r\n'),
    );
    const created = await create({
      kind: 'product_edit',
      products: { filters: { vendor: 'Editor' } },
      changes: {
        vendor: 'Edited',
        price: { kind: 'by_amount', amount: -500 },
        compareAtPrice: 'previous_price',
      },
    });
    expect(created.upload).toBeNull();
    const job = await finished(created.job.id);

    expect(job).toMatchObject({
      status: 'succeeded',
      progress: { current: 2 },
      summary: { created: 0, updated: 1, unchanged: 0, failed: 1 },
    });
    expect(await downloaded(job.errorReport)).toContain('edit-b');
    expect(await priced('edit-a')).toEqual([
      { status: 'active', vendor: 'Edited', price: 1_500, before: 2_000 },
    ]);
    // Not in part: the vendor of a product whose price cannot be lowered stays, too.
    expect(await priced('edit-b')).toMatchObject([{ vendor: 'Editor', price: 300, before: null }]);
    expect(await priced('edit-c')).toMatchObject([{ vendor: 'Somebody', price: 2_000 }]);
  });

  it('change the products they name', async () => {
    const list = await harness.call(
      'GET',
      `/admin/v1/stores/${merchant.storeId}/products?q=Edit%20C`,
      { cookie: merchant.cookie },
    );
    const [product] = list.body.data as { id: string }[];
    const created = await create({
      kind: 'product_edit',
      products: { ids: [product?.id] },
      changes: { status: 'archived' },
    });
    expect((await finished(created.job.id)).summary).toMatchObject({ updated: 1, failed: 0 });
    expect(await priced('edit-c')).toMatchObject([{ status: 'archived', price: 2_000 }]);
  });
});

describe('inventory exports and imports (P2.7.4)', () => {
  it('sets on-hand quantities by SKU and exports them', async () => {
    const job = await importFile(
      'inventory_import',
      ['SKU,On Hand', 'LAMP-A-RED,7', 'LAMP-A-BLUE,3', 'NO-SUCH-SKU,1'].join('\r\n'),
    );

    expect(job.summary).toEqual({ created: 0, updated: 2, unchanged: 0, failed: 1 });
    expect(await downloaded(job.errorReport)).toContain('NO-SUCH-SKU');

    const exported = await create({ kind: 'inventory_export' });
    const csv = await downloaded((await finished(exported.job.id)).result);
    expect(csv).toMatch(/LAMP-A-RED,[^,]*,7,/);
    expect(csv).toMatch(/LAMP-A-BLUE,[^,]*,3,/);

    const again = await importFile('inventory_import', 'SKU,On Hand\r\nLAMP-A-RED,7\r\n');
    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 1, failed: 0 });
  });
});

describe('the job list and cancellation (P2.7.1)', () => {
  it('lists the store’s jobs newest first and cancels one that waits for its file', async () => {
    const created = await create({
      kind: 'product_import',
      file: { filename: 'later.csv', byteSize: 10 },
      dryRun: false,
    });
    const cancelled = await harness.call('POST', path(`/${created.job.id}/cancel`), {
      cookie: merchant.cookie,
    });
    expect(cancelled.status, cancelled.text).toBe(202);
    expect((cancelled.body as unknown as JobBody).status).toBe('cancelled');

    const list = await harness.call('GET', path('?limit=2'), { cookie: merchant.cookie });
    expect(list.status, list.text).toBe(200);
    const page = list.body as unknown as { data: JobBody[]; page: { nextCursor: string | null } };
    expect(page.data[0]?.id).toBe(created.job.id);
    expect(page.page.nextCursor).not.toBeNull();
  });
});

describe('a large import (P2-WP7 Verify)', () => {
  it('imports 1,000 products with 3,000 variants in under two minutes, and again without duplicates', async ({
    annotate,
  }) => {
    const rows = [
      'Handle,Title,Status,Vendor,Product Type,Tags,Option1 Name,Option1 Value,Variant SKU,Variant Price',
    ];
    for (let product = 0; product < 1_000; product += 1) {
      const handle = `bulk-${String(product).padStart(4, '0')}`;
      ['Small', 'Medium', 'Large'].forEach((size, index) => {
        rows.push(
          index === 0
            ? `${handle},Product ${String(product)},active,Maker,Lamp,"bulk, test",Size,${size},${handle}-${size},${String(10 + index)}.00`
            : `${handle},,,,,,,${size},${handle}-${size},${String(10 + index)}.00`,
        );
      });
    }
    const csv = rows.join('\r\n');

    const started = performance.now();
    const job = await importFile('product_import', csv, { timeoutMs: 180_000 });
    const elapsed = performance.now() - started;

    expect(job).toMatchObject({ status: 'succeeded', issueCount: 0 });
    expect(job.summary).toEqual({ created: 1_000, updated: 0, unchanged: 0, failed: 0 });
    expect(await liveProducts('bulk-')).toBe(1_000);
    expect(await liveVariants('bulk-')).toBe(3_000);
    await annotate(
      `1,000 products with 3,000 variants imported in ${(elapsed / 1_000).toFixed(1)} s`,
    );
    expect(elapsed).toBeLessThan(LARGE_IMPORT_BUDGET_MS);

    const again = await importFile('product_import', csv, { timeoutMs: 180_000 });
    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 1_000, failed: 0 });
    expect(await liveProducts('bulk-')).toBe(1_000);
    expect(await liveVariants('bulk-')).toBe(3_000);
  }, 420_000);
});
