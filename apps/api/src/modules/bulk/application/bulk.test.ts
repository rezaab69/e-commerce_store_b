import { CUSTOMER_CSV_COLUMNS, INVENTORY_CSV_COLUMNS, PRODUCT_CSV_COLUMNS } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { csvRecord } from '../domain/csv.ts';
import { INVENTORY_COLUMNS } from '../domain/inventory-csv.ts';
import { PRODUCT_COLUMNS } from '../domain/product-csv.ts';
import {
  bulkTestbed,
  PNG,
  TEST_STORE,
  TEST_USER,
  type BulkTestbed,
} from '../test-support/testbed.ts';
import type { BulkActor, CreateRequest, ImportKind } from './jobs.ts';
import type { BulkJobRecord } from './ports.ts';
import { createBulkUseCases } from './use-cases.ts';

const EVERYTHING = new Set([
  'products:read',
  'products:write',
  'inventory:read',
  'inventory:write',
  'customers:read',
  'customers:write',
  'customers:export',
  'orders:read',
  'settings:read',
  'content:read',
  'discounts:read',
  'audit:read',
]);

function actor(permissions: ReadonlySet<string> = EVERYTHING): BulkActor {
  return { userId: TEST_USER, may: (permission) => permissions.has(permission) };
}

function world(options: { maxRows?: number } = {}) {
  const bed = bulkTestbed();
  return { bed, useCases: createBulkUseCases(bed.deps, options) };
}

type World = ReturnType<typeof world>;

const csv = (...records: string[][]): string => records.map((record) => csvRecord(record)).join('');

function valueOf<T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!result.ok) throw new Error(`expected success, got ${result.error.code}`);
  return result.value;
}

/** Creates an import, "uploads" its file, starts it and runs it. */
async function imported(
  { bed, useCases }: World,
  text: string,
  options: { kind?: ImportKind; dryRun?: boolean } = {},
): Promise<BulkJobRecord> {
  const created = valueOf(
    await useCases.createBulkJob.execute(TEST_STORE, actor(), {
      kind: options.kind ?? 'product_import',
      file: { filename: 'products.csv', byteSize: text.length },
      dryRun: options.dryRun ?? false,
    }),
  );
  bed.files.put(`stores/${TEST_STORE}/bulk/${created.job.id}/input.csv`, text);
  valueOf(await useCases.startBulkJob.execute(actor(), created.job.id));
  await useCases.runBulkJob.execute(TEST_STORE, created.job.id, bed.inStore);
  return job(bed, created.job.id);
}

function job(bed: BulkTestbed, id: Uuid): BulkJobRecord {
  const found = bed.jobs.rows.get(id);
  if (found === undefined) throw new Error('no job');
  return found;
}

const HEADER = ['Handle', 'Title', 'Option1 Name', 'Option1 Value', 'Variant SKU', 'Variant Price'];
const PRODUCTS = csv(
  HEADER,
  ['linen-shirt', 'Linen Shirt', 'Size', 'S', 'LS-S', '25'],
  ['linen-shirt', '', '', 'M', 'LS-M', '27'],
  ['mug', 'Mug', '', '', 'MUG', '9'],
);

describe('starting jobs (P2.7.1)', () => {
  it('queues an export at once, and runs it once the unit commits', async () => {
    const { bed, useCases } = world();
    const created = valueOf(
      await useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_export',
        filters: {},
      }),
    );
    expect(created.upload).toBeNull();
    expect(created.job).toMatchObject({
      kind: 'product_export',
      status: 'queued',
      createdBy: TEST_USER,
    });
    expect(bed.ran).toEqual([created.job.id]);
  });

  it('gives an import an upload slot, and queues it when started', async () => {
    const { bed, useCases } = world();
    const created = valueOf(
      await useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_import',
        file: { filename: 'products.csv', byteSize: 120 },
        dryRun: true,
      }),
    );
    const key = `stores/${TEST_STORE}/bulk/${created.job.id}/input.csv`;
    expect(created.job).toMatchObject({ status: 'awaiting_file', dryRun: true, inputKey: key });
    expect(created.upload?.url).toBe(`https://files.test/${key}?length=120`);
    expect(bed.ran).toEqual([]);

    const started = valueOf(await useCases.startBulkJob.execute(actor(), created.job.id));
    expect(started.status).toBe('queued');
    expect(bed.ran).toEqual([created.job.id]);
    const again = await useCases.startBulkJob.execute(actor(), created.job.id);
    expect(!again.ok && again.error.code).toBe('conflict');
  });

  it.each([
    ['product_import', 'products:write'],
    ['inventory_import', 'inventory:write'],
    ['inventory_export', 'inventory:read'],
    ['customer_import', 'customers:write'],
    ['customer_export', 'customers:export'],
    ['order_export', 'orders:read'],
    ['audit_export', 'audit:read'],
    ['store_export', 'customers:export'],
    ['store_export', 'audit:read'],
  ] as const)('needs a permission of its own for a %s', async (kind, permission) => {
    const { bed, useCases } = world();
    const request: CreateRequest =
      kind === 'store_export'
        ? { kind }
        : kind === 'inventory_export'
          ? { kind, locationId: null }
          : kind === 'customer_export' || kind === 'order_export' || kind === 'audit_export'
            ? { kind, filters: {} }
            : { kind, file: { filename: 'x.csv', byteSize: 1 }, dryRun: false };
    const without = new Set([...EVERYTHING].filter((granted) => granted !== permission));
    const refused = await useCases.createBulkJob.execute(TEST_STORE, actor(without), request);
    expect(!refused.ok && refused.error).toMatchObject({ code: 'forbidden', meta: { permission } });
    expect(bed.jobs.rows.size).toBe(0);
  });

  it('shows only the kinds a member may see', async () => {
    const { useCases } = world();
    valueOf(
      await useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_export',
        filters: {},
      }),
    );
    const inventory = valueOf(
      await useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'inventory_export',
        locationId: null,
      }),
    );
    const productsOnly = actor(new Set(['products:read']));

    const listed = await useCases.listBulkJobs.execute(productsOnly, { after: null, limit: 10 });
    expect(listed.map(({ kind }) => kind)).toEqual(['product_export']);
    const hidden = await useCases.getBulkJob.execute(productsOnly, inventory.job.id);
    expect(!hidden.ok && hidden.error.code).toBe('not_found');
  });
});

describe('product imports (P2.7.2, P2.7.3)', () => {
  it('imports each product, and counts its rows as progress', async () => {
    const w = world();
    const done = await imported(w, PRODUCTS);

    expect(done).toMatchObject({
      status: 'succeeded',
      progressCurrent: 3,
      progressTotal: 3,
      summary: { created: 2, updated: 0, unchanged: 0, failed: 0 },
      errorReportKey: null,
    });
    expect(w.bed.productOf('linen-shirt')).toMatchObject({
      title: 'Linen Shirt',
      options: [{ name: 'Size', values: ['S', 'M'] }],
      variants: [
        { sku: 'LS-S', optionValues: ['S'], priceAmount: 2500 },
        { sku: 'LS-M', optionValues: ['M'], priceAmount: 2700 },
      ],
    });
  });

  it('creates nothing again when the same file is imported again', async () => {
    const w = world();
    await imported(w, PRODUCTS);
    const again = await imported(w, PRODUCTS);

    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 2, failed: 0 });
    expect(w.bed.state.products.size).toBe(2);
  });

  it('leaves out a product with problems, and reports its rows', async () => {
    const w = world();
    const done = await imported(
      w,
      csv(
        HEADER,
        ['good', 'Good', '', '', 'G', '1'],
        ['bad', 'Bad', '', '', 'B', '1.234'],
        ['untitled', '', '', '', 'U', '1'],
        ['UPPER CASE', 'Bad handle', '', '', 'H', '1'],
      ),
    );

    expect(done.status).toBe('succeeded');
    expect(done.summary).toEqual({ created: 1, updated: 0, unchanged: 0, failed: 3 });
    expect([...w.bed.state.products.keys()]).toEqual(['good']);
    const report = w.bed.files.text(done.errorReportKey ?? '');
    expect(report?.split('\r\n').slice(0, 4)).toEqual([
      '﻿Line,Item,Column,Problem',
      expect.stringMatching(/^3,bad,Variant Price,/u) as string,
      '4,untitled,Title,A new product needs a title.',
      expect.stringMatching(/^5,upper case,Handle,/u) as string,
    ]);
  });

  it('fetches each image once, stores it in the library, and uses it', async () => {
    const w = world();
    w.bed.web.set('https://cdn.test/lamp.png', PNG);
    const done = await imported(
      w,
      csv(
        ['Handle', 'Title', 'Image URLs', 'Variant Image'],
        ['a', 'A', 'https://cdn.test/lamp.png', '1'],
        ['b', 'B', 'https://cdn.test/lamp.png', ''],
      ),
    );
    expect(done.summary.created).toBe(2);
    expect(w.bed.fetched).toEqual(['https://cdn.test/lamp.png']);
    const [image] = w.bed.state.images.values();
    expect(w.bed.productOf('a')).toMatchObject({
      mediaIds: [image],
      variants: [{ mediaId: image }],
    });
    expect(w.bed.productOf('b')?.mediaIds).toEqual([image]);
  });

  it('uses an image of the library by its identifier, without fetching', async () => {
    const w = world();
    const image = w.bed.addImage(PNG);
    await imported(
      w,
      csv(
        ['Handle', 'Title', 'Image URLs', 'Image IDs'],
        ['a', 'A', 'https://img.test/old', encodeTypeId(ID_PREFIXES.media, image)],
      ),
    );
    expect(w.bed.fetched).toEqual([]);
    expect(w.bed.productOf('a')?.mediaIds).toEqual([image]);
  });

  it('refuses a product whose image is refused, saying why', async () => {
    const w = world();
    w.bed.web.set('http://10.0.0.1/x.png', 'address');
    w.bed.web.set('https://cdn.test/page.html', new TextEncoder().encode('<html>'));
    const done = await imported(
      w,
      csv(
        ['Handle', 'Title', 'Image URLs'],
        ['a', 'A', 'http://10.0.0.1/x.png'],
        ['b', 'B', 'https://cdn.test/page.html'],
      ),
    );
    expect(done.summary).toMatchObject({ created: 0, failed: 2 });
    const issues = await w.bed.jobs.issues(done.id);
    expect(issues).toEqual([
      {
        line: 2,
        item: 'a',
        column: 'Image URLs',
        message: 'Image 1: could not be fetched (address).',
      },
      {
        line: 3,
        item: 'b',
        column: 'Image URLs',
        message: 'Image 1: is not an image the library takes (unsupported_type).',
      },
    ]);
  });

  it('changes nothing in a dry run, and counts what it would do', async () => {
    const w = world();
    w.bed.web.set('https://cdn.test/lamp.png', PNG);
    const done = await imported(
      w,
      csv(
        ['Handle', 'Title', 'Image URLs'],
        ['a', 'A', 'https://cdn.test/lamp.png'],
        ['b', '', ''],
      ),
      { dryRun: true },
    );
    expect(done).toMatchObject({ status: 'succeeded', summary: { created: 1, failed: 1 } });
    expect(w.bed.state.products.size).toBe(0);
    expect(w.bed.state.images.size).toBe(0);
  });

  it.each([
    ['an unknown column', csv(['Handle', 'Colour'], ['a', 'red']), 'invalid_header'],
    ['no rows at all', '', 'invalid_header'],
    ['bytes that are not UTF-8', new Uint8Array([0x48, 0x61, 0xff, 0x0a]), 'not_csv'],
    ['a quote left open', 'Handle\n"a\n', 'not_csv'],
  ])('fails a file with %s', async (_name, content, reason) => {
    const w = world();
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_import',
        file: { filename: 'x.csv', byteSize: 1 },
        dryRun: false,
      }),
    );
    w.bed.files.put(created.job.inputKey ?? '', content);
    valueOf(await w.useCases.startBulkJob.execute(actor(), created.job.id));
    await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore);
    expect(job(w.bed, created.job.id)).toMatchObject({ status: 'failed', failureReason: reason });
  });

  it('fails a job whose file never came, and one too long, before importing anything', async () => {
    const w = world({ maxRows: 2 });
    const missing = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_import',
        file: { filename: 'x.csv', byteSize: 1 },
        dryRun: false,
      }),
    );
    valueOf(await w.useCases.startBulkJob.execute(actor(), missing.job.id));
    await w.useCases.runBulkJob.execute(TEST_STORE, missing.job.id, w.bed.inStore);
    expect(job(w.bed, missing.job.id)).toMatchObject({
      status: 'failed',
      failureReason: 'file_missing',
    });

    const long = await imported(w, PRODUCTS);
    expect(long).toMatchObject({ status: 'failed', failureReason: 'too_many_rows' });
    expect(w.bed.state.products.size).toBe(0);
  });

  it('resumes after the rows it already imported', async () => {
    const w = world();
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_import',
        file: { filename: 'x.csv', byteSize: 1 },
        dryRun: false,
      }),
    );
    w.bed.files.put(created.job.inputKey ?? '', PRODUCTS);
    // A worker imported the shirt's two rows, then stopped.
    await w.bed.jobs.update(
      created.job.id,
      { status: 'running', progressCurrent: 2 },
      w.bed.clock.now(),
    );

    await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore);
    expect([...w.bed.state.products.keys()]).toEqual(['mug']);
    expect(job(w.bed, created.job.id)).toMatchObject({ status: 'succeeded', progressCurrent: 3 });
  });
});

describe('the store’s cap and cancellation (P2.7.1)', () => {
  it('runs at most two of a store’s jobs at once; the others wait', async () => {
    const w = world();
    const ids: Uuid[] = [];
    for (let index = 0; index < 3; index += 1) {
      const created = valueOf(
        await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
          kind: 'product_export',
          filters: {},
        }),
      );
      ids.push(created.job.id);
    }
    for (const id of ids.slice(0, 2)) {
      await w.bed.jobs.update(id, { status: 'running' }, w.bed.clock.now());
    }
    const [, , third] = ids;
    if (third === undefined) throw new Error('three jobs');
    expect(await w.useCases.runBulkJob.execute(TEST_STORE, third, w.bed.inStore)).toBe('deferred');
    expect(w.bed.deferred).toEqual([third]);
    expect(job(w.bed, third).status).toBe('queued');
  });

  it('ends a queued job at once, and refuses to cancel a finished one', async () => {
    const w = world();
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_export',
        filters: {},
      }),
    );
    const cancelled = valueOf(await w.useCases.cancelBulkJob.execute(actor(), created.job.id));
    expect(cancelled.status).toBe('cancelled');
    expect(await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore)).toBe(
      'skipped',
    );
    const again = await w.useCases.cancelBulkJob.execute(actor(), created.job.id);
    expect(!again.ok && again.error.code).toBe('conflict');
  });

  it('stops a running import after the product it is writing', async () => {
    const w = world();
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_import',
        file: { filename: 'x.csv', byteSize: 1 },
        dryRun: false,
      }),
    );
    w.bed.files.put(created.job.inputKey ?? '', PRODUCTS);
    valueOf(await w.useCases.startBulkJob.execute(actor(), created.job.id));
    // The member cancels while the first product is written.
    const catalog = w.bed.deps.catalog;
    const importProduct = catalog.importProduct.bind(catalog);
    catalog.importProduct = async (storeId, product) => {
      const outcome = await importProduct(storeId, product);
      if (job(w.bed, created.job.id).cancelRequestedAt === null) {
        valueOf(await w.useCases.cancelBulkJob.execute(actor(), created.job.id));
      }
      return outcome;
    };
    expect(await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore)).toBe(
      'cancelled',
    );
    expect([...w.bed.state.products.keys()]).toEqual(['linen-shirt']);
  });
});

describe('exports (P2.7.4)', () => {
  it('writes every product as rows a later import reads back unchanged', async () => {
    const w = world();
    await imported(w, PRODUCTS);
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_export',
        filters: {},
      }),
    );
    await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore);
    const done = valueOf(await w.useCases.getBulkJob.execute(actor(), created.job.id));

    expect(done).toMatchObject({
      status: 'succeeded',
      progressCurrent: 2,
      summary: { created: 2 },
    });
    expect(done.result?.filename).toBe('products-2026-12-10.csv');
    const text = w.bed.files.text(done.resultKey ?? '') ?? '';
    expect(text.split('\r\n')).toHaveLength(1 + 3 + 1);

    const again = await imported(w, text);
    expect(again.summary).toEqual({ created: 0, updated: 0, unchanged: 2, failed: 0 });
  });

  it('writes the levels of each location', async () => {
    const w = world();
    const variant = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e99' as Uuid;
    w.bed.locations.push({ id: 'loc-1' as Uuid, name: 'Shop', isDefault: true, isActive: true });
    w.bed.variants.push({
      id: variant,
      sku: 'MUG',
      title: 'Default',
      productTitle: 'Mug',
      tracked: true,
    });
    w.bed.state.levels.set(`loc-1|${variant}`, 4);
    const created = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'inventory_export',
        locationId: null,
      }),
    );
    await w.useCases.runBulkJob.execute(TEST_STORE, created.job.id, w.bed.inStore);
    const done = job(w.bed, created.job.id);
    expect(w.bed.files.text(done.resultKey ?? '')).toBe(
      '﻿' +
        csv(
          [
            'Location',
            'Product',
            'Variant',
            'SKU',
            'Variant ID',
            'On Hand',
            'Committed',
            'Available',
          ],
          [
            'Shop',
            'Mug',
            'Default',
            'MUG',
            encodeTypeId(ID_PREFIXES.variant, variant),
            '4',
            '0',
            '4',
          ],
        ),
    );
  });
});

describe('inventory imports (P2.7.4)', () => {
  function stocked(w: World) {
    const [mug, tee, teeCopy, untracked] = [
      '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e91',
      '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e92',
      '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e93',
      '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e94',
    ] as Uuid[];
    w.bed.locations.push(
      { id: 'loc-1' as Uuid, name: 'Shop', isDefault: true, isActive: true },
      { id: 'loc-2' as Uuid, name: 'Warehouse', isDefault: false, isActive: true },
    );
    w.bed.variants.push(
      { id: mug ?? ('' as Uuid), sku: 'MUG', title: 'Default', productTitle: 'Mug', tracked: true },
      { id: tee ?? ('' as Uuid), sku: 'TEE', title: 'S', productTitle: 'Tee', tracked: true },
      { id: teeCopy ?? ('' as Uuid), sku: 'TEE', title: 'M', productTitle: 'Tee', tracked: true },
      {
        id: untracked ?? ('' as Uuid),
        sku: 'GIFT',
        title: 'Default',
        productTitle: 'Card',
        tracked: false,
      },
    );
    return { mug, tee };
  }

  it('sets each row’s on hand, by SKU or identifier, at the named or default location', async () => {
    const w = world();
    const { mug, tee } = stocked(w);
    const done = await imported(
      w,
      csv(
        ['Location', 'SKU', 'Variant ID', 'On Hand'],
        ['', 'MUG', '', '5'],
        ['warehouse', '', encodeTypeId(ID_PREFIXES.variant, tee ?? ('' as Uuid)), '7'],
        ['Shop', 'TEE', '', '1'],
        ['Attic', 'MUG', '', '1'],
        ['', 'GIFT', '', '1'],
        ['', 'NOPE', '', '1'],
        ['', 'MUG', '', 'many'],
      ),
      { kind: 'inventory_import' },
    );
    expect(done.summary).toEqual({ created: 0, updated: 2, unchanged: 0, failed: 5 });
    expect(w.bed.state.levels.get(`loc-1|${mug ?? ''}`)).toBe(5);
    expect(w.bed.state.levels.get(`loc-2|${tee ?? ''}`)).toBe(7);
    expect((await w.bed.jobs.issues(done.id)).map(({ line, column }) => [line, column])).toEqual([
      [8, 'On Hand'],
      [4, 'SKU'],
      [5, 'Location'],
      [6, 'On Hand'],
      [7, 'SKU'],
    ]);
  });

  it('changes nothing in a dry run', async () => {
    const w = world();
    stocked(w);
    const done = await imported(w, csv(['SKU', 'On Hand'], ['MUG', '5']), {
      kind: 'inventory_import',
      dryRun: true,
    });
    expect(done.summary.updated).toBe(1);
    expect(w.bed.state.levels.size).toBe(0);
  });
});

describe('the nightly cleanup (P2.7.1)', () => {
  it('deletes jobs and files after 7 days, fails jobs whose worker is gone, enqueues waiting ones', async () => {
    const w = world();
    const old = await imported(w, PRODUCTS);
    const stalled = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'product_export',
        filters: {},
      }),
    );
    await w.bed.jobs.update(stalled.job.id, { status: 'running' }, w.bed.clock.now());
    w.bed.clock.advance(2 * 60 * 60 * 1_000);
    const fresh = await imported(w, PRODUCTS);

    const waiting = valueOf(
      await w.useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'inventory_export',
        locationId: null,
      }),
    );
    w.bed.clock.advance(61 * 60 * 1_000);
    expect(await w.useCases.cleanUpBulkJobs.execute(TEST_STORE, w.bed.inStore)).toEqual({
      removed: 0,
      stalled: 1,
      requeued: 1,
    });
    expect(w.bed.deferred).toEqual([waiting.job.id]);
    expect(job(w.bed, stalled.job.id)).toMatchObject({
      status: 'failed',
      failureReason: 'internal_error',
    });

    w.bed.clock.advance(7 * 24 * 60 * 60 * 1_000 - 3 * 60 * 60 * 1_000);
    expect(await w.useCases.cleanUpBulkJobs.execute(TEST_STORE, w.bed.inStore)).toMatchObject({
      removed: 2,
      stalled: 0,
    });
    expect(w.bed.jobs.rows.has(old.id)).toBe(false);
    expect(w.bed.files.objects.has(old.inputKey ?? '')).toBe(false);
    expect(w.bed.jobs.rows.has(fresh.id)).toBe(true);
  });
});

describe('the CSV formats of the contracts (P2.7.2)', () => {
  it('are the columns the importers read and the exports write', () => {
    expect([...PRODUCT_CSV_COLUMNS]).toEqual([...PRODUCT_COLUMNS]);
    expect([...INVENTORY_CSV_COLUMNS]).toEqual([...INVENTORY_COLUMNS]);
  });
});

describe('customers (P6.1.3; CUS-005)', () => {
  const FILE = csv(
    ['Email', 'First Name', 'Accepts Marketing', 'City', 'Country Code'],
    ['ada@example.test', 'Ada', 'true', '', ''],
    ['not an email', 'Eve', '', '', ''],
    ['bob@example.test', 'Bob', '', '', 'DE'],
    ['cat@example.test', 'Broken', '', '', ''],
  );

  it('are imported row by row, and each problem names its line and column', async () => {
    const { bed, useCases } = world();
    const done = await imported({ bed, useCases }, FILE, { kind: 'customer_import' });

    expect(done).toMatchObject({
      status: 'succeeded',
      summary: { created: 1, updated: 0, unchanged: 0, failed: 3 },
    });
    expect(bed.jobs.rows.get(done.id)?.issues).toEqual([
      expect.objectContaining({ line: 3, item: 'not an email', column: 'Email' }),
      { line: 4, item: 'bob@example.test', column: 'City', message: 'The city is required.' },
      { line: 5, item: 'cat@example.test', column: null, message: 'Not now.' },
    ]);
    expect([...bed.state.customers.keys()]).toEqual(['ada@example.test']);
  });

  it('are only checked by a dry run', async () => {
    const { bed, useCases } = world();
    const done = await imported({ bed, useCases }, FILE, { kind: 'customer_import', dryRun: true });
    expect(done.summary).toMatchObject({ created: 1, failed: 3 });
    expect(bed.state.customers.size).toBe(0);
  });

  it('are exported page by page, subscribers alone when asked', async () => {
    const { bed, useCases } = world();
    const many = Array.from({ length: 120 }, (_, index) => [
      `c${String(index)}@example.test`,
      String(index % 2 === 0),
    ]);
    const file = csv(['Email', 'Accepts Marketing'], ...many);
    await imported({ bed, useCases }, file, { kind: 'customer_import' });

    const lines = async (filters: Record<string, string>) => {
      const created = valueOf(
        await useCases.createBulkJob.execute(TEST_STORE, actor(), {
          kind: 'customer_export',
          filters,
        }),
      );
      await useCases.runBulkJob.execute(TEST_STORE, created.job.id, bed.inStore);
      const { resultKey } = job(bed, created.job.id);
      return (bed.files.text(resultKey ?? '') ?? '').trim().split('\r\n');
    };
    const all = await lines({});
    expect(all).toHaveLength(121);
    expect(all[0]?.replace('\uFEFF', '')).toBe(CUSTOMER_CSV_COLUMNS.join(','));
    expect(await lines({ marketing: 'subscribed' })).toHaveLength(61);
  });

  it('are files for those alone who may export customers', async () => {
    const { useCases } = world();
    const { job: created } = valueOf(
      await useCases.createBulkJob.execute(TEST_STORE, actor(), {
        kind: 'customer_export',
        filters: {},
      }),
    );
    const reader = actor(new Set(['products:read', 'customers:read']));
    expect(await useCases.getBulkJob.execute(reader, created.id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await useCases.listBulkJobs.execute(reader, { after: null, limit: 10 })).toEqual([]);
  });
});
