// Imports and exports from the admin (CAT-008, INV-006; P2.7.5). An import is a job that waits
// for its file: the API gives a pre-signed address, the browser sends the CSV there, straight to
// object storage and never through the API, and then starts the job. The worker runs it; the
// screens follow it (UX §5 "Long-running work").
import {
  BULK_IMPORT_MAX_BYTES,
  BULK_FILENAME_MAX_LENGTH,
  CUSTOMER_CSV_COLUMNS,
  INVENTORY_CSV_COLUMNS,
  type Permission,
  PRODUCT_CSV_COLUMNS,
  STORE_EXPORT_PERMISSIONS,
} from '@sb/contracts';
import type { IdGenerator } from '@sb/core';

import type { AdminApi, BulkJob, MeStore } from '../api.ts';
import { can } from '../shell/navigation.ts';
import type { FileOrigin } from './column-mapping.tsx';

export type BulkKind = BulkJob['kind'];
export type ImportKind = Extract<BulkKind, `${string}_import`>;
/** The exports of one kind of thing; everything at once has a dialog of its own. */
export type ExportKind = Exclude<Extract<BulkKind, `${string}_export`>, 'store_export'>;

/** What creating, and so cancelling, a job of each kind needs, as the API checks it. */
const PERMISSIONS_OF: Readonly<Record<BulkKind, readonly Permission[]>> = {
  product_import: ['products:write'],
  product_edit: ['products:write'],
  product_export: ['products:read'],
  inventory_import: ['inventory:write'],
  inventory_export: ['inventory:read'],
  customer_import: ['customers:write'],
  customer_export: ['customers:export'],
  order_export: ['orders:read'],
  audit_export: ['audit:read'],
  store_export: STORE_EXPORT_PERMISSIONS,
};

/** Whether the member may start, and so cancel, a job of this kind. */
export function mayRun(store: MeStore, kind: BulkKind): boolean {
  return PERMISSIONS_OF[kind].every((permission) => can(store, permission));
}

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

/** The kind of import, with what the API is told of the file when it is not the platform's own. */
function originOf(kind: ImportKind, origin: FileOrigin | null) {
  if (origin === null || kind === 'inventory_import') return { kind };
  const { source, mapping, amountsIn } = origin;
  const read = {
    source,
    ...(Object.keys(mapping).length === 0 ? {} : { columns: { ...mapping } }),
  };
  return kind === 'product_import' ? { kind, ...read, amountsIn } : { kind, ...read };
}

/** Creates the job, sends the file to storage with exactly the headers the API named, starts it. */
export async function startImport(
  { api, ids }: { readonly api: AdminApi; readonly ids: IdGenerator },
  storeId: string,
  request: {
    readonly kind: ImportKind;
    readonly file: File;
    readonly dryRun: boolean;
    /** Where the file comes from; the platform's own format when it is left out. */
    readonly origin?: FileOrigin | null;
  },
  fetchFile: typeof fetch = fetch,
): Promise<BulkJob> {
  const { kind, file, dryRun, origin = null } = request;
  const created = await api.createBulkJob({
    params: { storeId },
    body: {
      file: { filename: file.name.slice(0, BULK_FILENAME_MAX_LENGTH), byteSize: file.size },
      dryRun,
      ...originOf(kind, origin),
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

const TEMPLATES: Readonly<Record<ImportKind, readonly [string, readonly string[]]>> = {
  product_import: ['products', PRODUCT_CSV_COLUMNS],
  inventory_import: ['inventory', INVENTORY_CSV_COLUMNS],
  customer_import: ['customers', CUSTOMER_CSV_COLUMNS],
};

/** The template of an import: the columns an export writes, as a CSV file's header. */
export function templateOf(kind: ImportKind): { readonly filename: string; readonly text: string } {
  const [name, columns] = TEMPLATES[kind];
  return {
    filename: `${name}-template.csv`,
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
