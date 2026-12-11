// Imports and exports of the Admin API (CAT-008, INV-006; API design §6.2, §10.2; P2-WP7): a bulk
// job runs in the background, and its client polls it. An import sends its file straight to
// object storage, as media does: creating the job gives an upload slot, and starting it confirms
// the upload. An export writes a file the job then offers for download. Each kind needs its own
// permission besides `products:read`: `products:write` to import products, `inventory:write` to
// import stock, `inventory:read` to export it.
import { z } from 'zod';

import { PRODUCT_STATUSES } from './catalog.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Imports and exports'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const BulkJobId = typeIdSchema('bulkJob');

export const BULK_JOB_KINDS = [
  'product_import',
  'product_export',
  'inventory_import',
  'inventory_export',
] as const;

export const BULK_JOB_STATUSES = [
  'awaiting_file',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;

/** Why a job failed as a whole, rather than row by row. */
export const BULK_JOB_FAILURES = [
  'file_missing',
  'file_too_large',
  'not_csv',
  'invalid_header',
  'too_many_rows',
  'internal_error',
] as const;

/** The largest import file, in bytes. */
export const BULK_IMPORT_MAX_BYTES = 50 * 1024 * 1024;

/** The most data rows an import file may have (NFR capacity: rows per CSV import). */
export const BULK_IMPORT_MAX_ROWS = 50_000;

export const BULK_FILENAME_MAX_LENGTH = 255;

/**
 * The product CSV's columns, in the order an export writes them: the template's header. Names are
 * matched case aside; only `Handle` is required (the format: `apps/api/src/modules/bulk/README.md`).
 */
export const PRODUCT_CSV_COLUMNS = [
  'Handle',
  'Title',
  'Description',
  'Status',
  'Vendor',
  'Product Type',
  'Tags',
  'SEO Title',
  'SEO Description',
  'Option1 Name',
  'Option1 Value',
  'Option2 Name',
  'Option2 Value',
  'Option3 Name',
  'Option3 Value',
  'Variant SKU',
  'Variant Barcode',
  'Variant Price',
  'Variant Compare At Price',
  'Variant Cost',
  'Variant Taxable',
  'Variant Requires Shipping',
  'Variant Weight (g)',
  'Variant Inventory Tracked',
  'Variant Inventory Policy',
  'Variant Low Stock Threshold',
  'Variant Image',
  'Image URLs',
  'Image IDs',
] as const;

/**
 * The inventory CSV's columns, in the order an export writes them. An import needs `On Hand` and
 * `Variant ID` or `SKU`; `Location` empty means the default location; the rest is not read.
 */
export const INVENTORY_CSV_COLUMNS = [
  'Location',
  'Product',
  'Variant',
  'SKU',
  'Variant ID',
  'On Hand',
  'Committed',
  'Available',
] as const;

const ShortText = z.string().trim().min(1).max(255);

export const ProductExportFilters = z
  .object({
    q: z.string().trim().min(1).max(255).optional(),
    status: z.enum(PRODUCT_STATUSES).optional(),
    vendor: ShortText.optional(),
    productType: ShortText.optional(),
    tag: ShortText.optional(),
    collectionId: typeIdSchema('collection').optional(),
    stock: z.enum(['in_stock', 'out_of_stock']).optional(),
  })
  .meta({
    id: 'ProductExportFilters',
    description: 'The product list’s filters (`listProducts`); none exports every product.',
  });

const ImportFile = z.object({
  filename: z.string().trim().min(1).max(BULK_FILENAME_MAX_LENGTH),
  byteSize: z
    .int()
    .positive()
    .max(BULK_IMPORT_MAX_BYTES)
    .meta({
      description: `The file’s exact size in bytes; at most ${String(BULK_IMPORT_MAX_BYTES)}.`,
    }),
});

export const CreateBulkJobRequest = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('product_import'),
      file: ImportFile,
      dryRun: z.boolean().default(false).meta({
        description: 'Check every row, products and images included, and change nothing.',
      }),
    }),
    z.object({
      kind: z.literal('inventory_import'),
      file: ImportFile,
      dryRun: z.boolean().default(false),
    }),
    z.object({
      kind: z.literal('product_export'),
      filters: ProductExportFilters.default({}),
    }),
    z.object({
      kind: z.literal('inventory_export'),
      locationId: typeIdSchema('location').optional().meta({
        description: 'Levels at this location; without one, at every location.',
      }),
    }),
  ])
  .meta({ id: 'CreateBulkJobRequest' });

const Download = z
  .object({
    url: z.url().meta({ description: 'Pre-signed: download the file from here.' }),
    filename: z.string(),
    expiresAt: Timestamp,
  })
  .nullable();

export const BulkJobSummary = z
  .object({
    created: z.int().nonnegative(),
    updated: z.int().nonnegative(),
    unchanged: z.int().nonnegative(),
    failed: z.int().nonnegative(),
  })
  .meta({
    id: 'BulkJobSummary',
    description:
      'Products (product imports) or levels (inventory imports) by outcome; an export counts ' +
      'what it wrote as `created`. A dry run counts what an import would do.',
  });

export const BulkJob = z
  .object({
    id: BulkJobId,
    kind: z.enum(BULK_JOB_KINDS),
    status: z.enum(BULK_JOB_STATUSES),
    dryRun: z.boolean(),
    filename: z.string().nullable().meta({ description: 'The imported file’s name.' }),
    filters: z.record(z.string(), z.string()).meta({ description: 'What an export selected.' }),
    progress: z.object({
      current: z.int().nonnegative(),
      total: z.int().nonnegative().nullable().meta({ description: 'Unknown until counted.' }),
    }),
    summary: BulkJobSummary,
    issueCount: z.int().nonnegative().meta({ description: 'Rows reported in the error report.' }),
    failureReason: z.enum(BULK_JOB_FAILURES).nullable(),
    cancelRequested: z.boolean(),
    result: Download.meta({ description: 'An export’s file, once it succeeded.' }),
    errorReport: Download.meta({ description: 'An import’s rows that failed, with why.' }),
    createdAt: Timestamp,
    startedAt: Timestamp.nullable(),
    finishedAt: Timestamp.nullable(),
  })
  .meta({ id: 'BulkJob', description: 'An import or export, kept for 7 days.' });

export const CreatedBulkJob = z
  .object({
    job: BulkJob,
    upload: z
      .object({
        method: z.literal('PUT'),
        url: z.url().meta({ description: 'Pre-signed: send the file here, not to the API.' }),
        headers: z.record(z.string(), z.string()).meta({
          description: 'Send exactly these headers with the file: storage refuses another length.',
        }),
        expiresAt: Timestamp,
      })
      .nullable()
      .meta({ description: 'An import’s upload slot, valid 15 minutes; `null` for an export.' }),
  })
  .meta({ id: 'CreatedBulkJob' });

export const BulkJobList = listOf(BulkJob).meta({ id: 'BulkJobList' });

const storeParams = z.object({ storeId: StoreId });
const jobParams = z.object({ storeId: StoreId, jobId: BulkJobId });

const JOBS_PATH = '/admin/v1/stores/{storeId}/bulk-jobs';
const ONE_JOB_PATH = `${JOBS_PATH}/{jobId}` as const;

export const createBulkJob = defineRoute({
  operationId: 'createBulkJob',
  surface: 'admin',
  method: 'POST',
  path: JOBS_PATH,
  summary: 'Start an import or export',
  description:
    'An export is queued at once (`queued`). An import waits for its file (`awaiting_file`): ' +
    'upload it to `upload`, then call `startBulkJob`. Besides `products:read`, the kind needs ' +
    '`products:write` (product import), `inventory:write` (inventory import) or ' +
    '`inventory:read` (inventory export): without it the answer is `403`.',
  tags,
  permission: 'products:read',
  audit: 'bulk_job.created',
  idempotency: 'required',
  params: storeParams,
  body: CreateBulkJobRequest,
  responses: { 201: CreatedBulkJob, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const startBulkJob = defineRoute({
  operationId: 'startBulkJob',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_JOB_PATH}/start`,
  summary: 'Start an import whose file is uploaded',
  description:
    'Queues an import in `awaiting_file`; answers `409` in any other status. A missing file ' +
    'fails the job (`file_missing`) once the worker looks for it.',
  tags,
  permission: 'products:read',
  audit: 'bulk_job.started',
  params: jobParams,
  responses: { 202: BulkJob, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

export const listBulkJobs = defineRoute({
  operationId: 'listBulkJobs',
  surface: 'admin',
  method: 'GET',
  path: JOBS_PATH,
  summary: 'List imports and exports',
  description:
    'Newest first: the jobs of the last 7 days whose kind the caller may see (inventory jobs ' +
    'need `inventory:read`).',
  tags,
  permission: 'products:read',
  params: storeParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: BulkJobList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const getBulkJob = defineRoute({
  operationId: 'getBulkJob',
  surface: 'admin',
  method: 'GET',
  path: ONE_JOB_PATH,
  summary: 'Get an import or export',
  description: 'Its progress, and links to its files, each valid 15 minutes.',
  tags,
  permission: 'products:read',
  params: jobParams,
  responses: { 200: BulkJob, 401: Problem, 403: Problem, 404: Problem },
});

export const cancelBulkJob = defineRoute({
  operationId: 'cancelBulkJob',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_JOB_PATH}/cancel`,
  summary: 'Cancel an import or export',
  description:
    'A job that has not started ends `cancelled` at once; a running one stops after the ' +
    'product it is writing, keeping what it already wrote. A finished job answers `409`.',
  tags,
  permission: 'products:read',
  audit: 'bulk_job.cancelled',
  params: jobParams,
  responses: { 202: BulkJob, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

export const BULK_ROUTES = Object.freeze([
  listBulkJobs,
  createBulkJob,
  getBulkJob,
  startBulkJob,
  cancelBulkJob,
] as const);
