import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createUuidV7Generator } from '@sb/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bulkTestbed, PNG, TEST_STORE, TEST_USER } from '../test-support/testbed.ts';
import { StoreArchive } from './archived-tables.ts';
import { safeFilename } from './store-archive.ts';
import { createBulkUseCases } from './use-cases.ts';

const ids = createUuidV7Generator();
const everything = { userId: TEST_USER, may: () => true };

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'archive-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

function world() {
  const bed = bulkTestbed();
  const useCases = createBulkUseCases(bed.deps);
  const run = async () => {
    const created = await useCases.createBulkJob.execute(TEST_STORE, everything, {
      kind: 'store_export',
    });
    if (!created.ok) throw new Error(created.error.code);
    const { id } = created.value.job;
    await useCases.runBulkJob.execute(TEST_STORE, id, bed.inStore);
    const done = await useCases.getBulkJob.execute(everything, id);
    if (!done.ok) throw new Error(done.error.code);
    return done.value;
  };
  return { bed, run, useCases };
}

/** The files of the archive, as `unzip` reads them. */
function opened(bytes: Uint8Array | undefined): (name: string) => Buffer {
  const file = path.join(folder, 'store.zip');
  writeFileSync(file, bytes ?? new Uint8Array());
  execFileSync('unzip', ['-q', file, '-d', path.join(folder, 'out')]);
  return (name) => readFileSync(path.join(folder, 'out', name));
}

describe('the archive of a store (DAT-002; P7.6.2)', () => {
  it('holds the CSV files, every record as JSON, and the originals of the library', async () => {
    const { bed, run } = world();
    const pages = Array.from({ length: 501 }, (_, index) => ({
      id: ids.next(),
      title: `Seite ${String(index)} – فارسی`,
    }));
    bed.tables.set('pages', pages);
    bed.tables.set('blogs', []);
    const id = ids.next();
    bed.library.push({ id, filename: '../a/b.png', key: 'stores/x/media/1' });
    bed.files.put('stores/x/media/1', PNG);

    const job = await run();

    expect(job).toMatchObject({ status: 'succeeded', issueCount: 0, progressTotal: 502 });
    expect(job.result?.filename).toBe('store-2026-12-10.zip');
    const read = opened(bed.files.objects.get(job.resultKey ?? ''));
    expect(JSON.parse(read('data/pages.json').toString())).toEqual(pages);
    expect(JSON.parse(read('data/blogs.json').toString())).toEqual([]);
    expect(read('products.csv').toString()).toMatch(/^\uFEFFHandle,Title/);
    expect(new Uint8Array(read(`media/${id}-.._a_b.png`))).toEqual(PNG);
    const manifest = JSON.parse(read('manifest.json').toString()) as { names: string[] };
    expect(manifest.names).toEqual([
      'products.csv',
      'inventory.csv',
      'customers.csv',
      'orders.csv',
      'audit-log.csv',
      'data/pages.json',
      'data/blogs.json',
      `media/${id}-.._a_b.png`,
    ]);
  });

  it('says which files storage no longer has, and gives the rest', async () => {
    const { bed, run } = world();
    bed.library.push({ id: ids.next(), filename: 'gone.png', key: 'nowhere' });

    const job = await run();

    expect(job).toMatchObject({ status: 'succeeded', issueCount: 1 });
    expect(bed.files.text(job.errorReportKey ?? '')).toContain('gone.png');
  });

  it('stops when asked to, and stores nothing', async () => {
    const { bed, run, useCases } = world();
    const { tables } = bed.deps.archive;
    bed.tables.set('pages', [{ id: ids.next() }]);
    const page = tables.page.bind(tables);
    tables.page = async (...asked) => {
      for (const { id } of bed.jobs.rows.values()) {
        await useCases.cancelBulkJob.execute(everything, id);
      }
      return page(...asked);
    };

    const job = await run();

    expect(job).toMatchObject({ status: 'cancelled', result: null });
    expect(bed.files.objects.size).toBe(0);
    expect(bed.files.aborted).toHaveLength(1);
  });

  it('needs the tables, which the worker’s system layer offers', () => {
    expect(() => new StoreArchive().tables).toThrow();
  });
});

describe('a file’s name in the archive', () => {
  it.each([
    ['photo.jpg', 'photo.jpg'],
    ['عکس.jpg', 'عکس.jpg'],
    ['a:b*c?.png', 'a_b_c_.png'],
    ['line\nbreak.png', 'line_break.png'],
    ['..', 'file'],
    ['name. ', 'name'],
  ])('%j becomes %j', (name, expected) => {
    expect(safeFilename(name)).toBe(expected);
  });
});
