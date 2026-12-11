// Imports and exports from the admin (CAT-008, INV-006; P2.7.5). An import is a job that waits
// for its file: the API gives a pre-signed address, the browser sends the CSV there, straight to
// object storage and never through the API, and then starts the job. The worker runs it; the
// screens follow it (UX §5 "Long-running work").
import {
  BULK_IMPORT_MAX_BYTES,
  BULK_FILENAME_MAX_LENGTH,
  INVENTORY_CSV_COLUMNS,
  type Permission,
  PRODUCT_CSV_COLUMNS,
} from '@sb/contracts';
import type { IdGenerator } from '@sb/core';

import type { AdminApi, BulkJob } from '../api.ts';

export type BulkKind = BulkJob['kind'];
export type ImportKind = Extract<BulkKind, 'product_import' | 'inventory_import'>;
export type ExportKind = Extract<BulkKind, 'product_export' | 'inventory_export'>;

/** What creating, and so cancelling, a job of each kind needs, as the API checks it. */
export const PERMISSION_OF: Readonly<Record<BulkKind, Permission>> = {
  product_import: 'products:write',
  product_export: 'products:read',
  inventory_import: 'inventory:write',
  inventory_export: 'inventory:read',
};

export type ImportRefusal = 'not_csv' | 'empty' | 'too_large';

/** Why the API would refuse the file before anything is sent, or `null`. */
export function importRefusalOf(file: {
  readonly name: string;
  readonly size: number;
}): ImportRefusal | null {
  if (!/\.csv$/iu.test(file.name)) return 'not_csv';
  if (file.size === 0) return 'empty';
  return file.size > BULK_IMPORT_MAX_BYTES ? 'too_large' : null;
}

/** Storage did not take the file. */
export class StorageRefused extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Storage refused the file with ${String(status)}`);
    this.name = 'StorageRefused';
    this.status = status;
  }
}

/** Creates the job, sends the file to storage with exactly the headers the API named, starts it. */
export async function startImport(
  { api, ids }: { readonly api: AdminApi; readonly ids: IdGenerator },
  storeId: string,
  request: { readonly kind: ImportKind; readonly file: File; readonly dryRun: boolean },
  fetchFile: typeof fetch = fetch,
): Promise<BulkJob> {
  const { kind, file, dryRun } = request;
  const created = await api.createBulkJob({
    params: { storeId },
    body: {
      kind,
      file: { filename: file.name.slice(0, BULK_FILENAME_MAX_LENGTH), byteSize: file.size },
      dryRun,
    },
    idempotencyKey: ids.next(),
  });
  if (created.upload === null) throw new Error('The API gave an import no upload address');
  const stored = await fetchFile(created.upload.url, {
    method: created.upload.method,
    headers: created.upload.headers,
    body: file,
  });
  if (!stored.ok) throw new StorageRefused(stored.status);
  return api.startBulkJob({ params: { storeId, jobId: created.job.id } });
}

/** Read by spreadsheet programs as a sign of UTF-8. */
const BYTE_ORDER_MARK = '\uFEFF';

/** The template of an import: the columns an export writes, as a CSV file's header. */
export function templateOf(kind: ImportKind): { readonly filename: string; readonly text: string } {
  const columns = kind === 'product_import' ? PRODUCT_CSV_COLUMNS : INVENTORY_CSV_COLUMNS;
  return {
    filename: kind === 'product_import' ? 'products-template.csv' : 'inventory-template.csv',
    // A byte order mark, as exports have, so that spreadsheet programs read UTF-8.
    text: `${BYTE_ORDER_MARK}${columns.join(',')}\r\n`,
  };
}

/** Saves `text` as a file the browser downloads. */
export function saveText(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
