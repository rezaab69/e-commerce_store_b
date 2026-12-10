import { BULK_IMPORT_MAX_BYTES } from '@sb/contracts';
import { createUuidV7Generator } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS } from '../../test/fake-api.ts';
import { importRefusalOf, startImport, StorageRefused, templateOf } from './transfer.ts';

const JOB_ID = `job_01h455vb4pex5vsknk084sn02q`;
const ids = createUuidV7Generator();

describe('importRefusalOf', () => {
  it('takes a CSV file of up to the API’s size', () => {
    expect(importRefusalOf({ name: 'Products.CSV', size: 10 })).toBeNull();
    expect(importRefusalOf({ name: 'products.csv', size: BULK_IMPORT_MAX_BYTES })).toBeNull();
  });

  it('refuses another type, an empty file and a file too large', () => {
    expect(importRefusalOf({ name: 'products.xlsx', size: 10 })).toBe('not_csv');
    expect(importRefusalOf({ name: 'products.csv', size: 0 })).toBe('empty');
    expect(importRefusalOf({ name: 'products.csv', size: BULK_IMPORT_MAX_BYTES + 1 })).toBe(
      'too_large',
    );
  });
});

describe('startImport', () => {
  const upload = {
    method: 'PUT' as const,
    url: 'https://storage.test/bulk/input.csv?signature=1',
    headers: { 'content-type': 'text/csv', 'content-length': '7' },
    expiresAt: '2026-12-10T10:15:00.000Z',
  };

  it('creates the job with a key, sends the file with the headers named, then starts it', async () => {
    const api = fakeApi({
      createBulkJob: () => Promise.resolve({ job: { id: JOB_ID } as never, upload }),
      startBulkJob: () => Promise.resolve({ id: JOB_ID, status: 'queued' } as never),
    });
    const put = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    const file = new File(['Handle\r\n'], 'products.csv', { type: 'text/csv' });

    const job = await startImport(
      { api, ids },
      IDS.store,
      { kind: 'product_import', file, dryRun: true },
      put,
    );

    expect(job).toMatchObject({ id: JOB_ID, status: 'queued' });
    expect(api.createBulkJob).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: {
        kind: 'product_import',
        file: { filename: 'products.csv', byteSize: file.size },
        dryRun: true,
      },
      idempotencyKey: expect.any(String) as unknown,
    });
    expect(put).toHaveBeenCalledWith(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body: file,
    });
    expect(api.startBulkJob).toHaveBeenCalledWith({
      params: { storeId: IDS.store, jobId: JOB_ID },
    });
  });

  it('does not start a job whose file storage refused', async () => {
    const api = fakeApi({
      createBulkJob: () => Promise.resolve({ job: { id: JOB_ID } as never, upload }),
    });
    const file = new File(['x'], 'products.csv');

    await expect(
      startImport({ api, ids }, IDS.store, { kind: 'inventory_import', file, dryRun: false }, () =>
        Promise.resolve(new Response(null, { status: 403 })),
      ),
    ).rejects.toBeInstanceOf(StorageRefused);
    expect(api.startBulkJob).not.toHaveBeenCalled();
  });
});

describe('templateOf', () => {
  it('is the header an export writes, readable by spreadsheet programs', () => {
    const products = templateOf('product_import');
    expect(products.filename).toBe('products-template.csv');
    expect(products.text.startsWith('﻿Handle,Title,Description,Status,')).toBe(true);
    expect(products.text.endsWith('Image URLs,Image IDs\r\n')).toBe(true);
    expect(templateOf('inventory_import').text).toBe(
      '﻿Location,Product,Variant,SKU,Variant ID,On Hand,Committed,Available\r\n',
    );
  });
});
