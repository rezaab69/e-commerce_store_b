// Imports and exports of the Admin API (CAT-008, INV-006; API design §6.2, §10.2; P2-WP7): a bulk
// job runs in the background, and its client polls it. An import sends its file straight to
// object storage, as media does: creating the job gives an upload slot, and starting it confirms
// the upload. An export writes a file the job then offers for download. Each kind needs its own
// permission besides `products:read`: `products:write` to import products, `inventory:write` to
// import stock, `inventory:read` to export it, `customers:write` to import customers,
// `customers:export` to export them (CUS-005) and `orders:read` to export orders (ORD-007), each of
// which is also needed to see such an export.
import { z } from 'zod';

import { auditFilterShape } from './audit.ts';
import {
  PRODUCT_STATUSES,
  PRODUCT_TAGS_MAX,
  PRODUCT_TEXT_MAX_LENGTH,
  ProductId,
} from './catalog.ts';
import { CUSTOMER_LISTED_STATES, CUSTOMER_TAG_MAX_LENGTH } from './customer-fields.ts';
import { CustomerId } from './customers.ts';
import { typeIdSchema } from './ids.ts';
import { IMPORT_FIELDS, IMPORT_SOURCES, type ImportField } from './import-sources.ts';
import { listOf, pageQuery } from './list.ts';
import {
  ORDER_FINANCIAL_STATUS_VALUES,
  ORDER_FULFILLMENT_STATUS_VALUES,
  ORDER_STATUS_VALUES,
  ORDER_TAG_MAX_LENGTH,
} from './orders.ts';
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
  'customer_import',
  'customer_export',
  'order_export',
  'audit_export',
  'store_export',
  'product_edit',
] as const;

export const BULK_JOB_STATUSES = [
  'awaiting_file',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;

/** What an export of the whole store takes: to read everything that is in it (DAT-002). */
export const STORE_EXPORT_PERMISSIONS = Object.freeze([
  'settings:read',
  'content:read',
  'discounts:read',
  'inventory:read',
  'orders:read',
  'audit:read',
  'customers:export',
] as const);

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

/**
 * The customer CSV's columns, in the order an export writes them. An import needs `Email`; a
 * column that is left out leaves its field as it is; the last three are not read.
 */
export const CUSTOMER_CSV_COLUMNS = [
  'Email',
  'First Name',
  'Last Name',
  'Phone',
  'Language',
  'Accepts Marketing',
  'Marketing Consent At',
  'Marketing Consent Source',
  'Tags',
  'Note',
  'Address First Name',
  'Address Last Name',
  'Company',
  'Address 1',
  'Address 2',
  'City',
  'Region Code',
  'Postal Code',
  'Country Code',
  'Address Phone',
  'Orders Count',
  'Total Spent',
  'Created At',
] as const;

/** One row per item of an order; what belongs to the whole order is on its first row (ORD-007). */
export const ORDER_CSV_COLUMNS = [
  'Order',
  'Placed At',
  'Email',
  'Phone',
  'Status',
  'Financial Status',
  'Fulfillment Status',
  'Currency',
  'Subtotal',
  'Discounts',
  'Shipping',
  'Taxes',
  'Total',
  'Refunded',
  'Discount Codes',
  'Shipping Method',
  'Payment Method',
  ...(['Shipping', 'Billing'] as const).flatMap((kind) => [
    `${kind} Name`,
    `${kind} Company`,
    `${kind} Address 1`,
    `${kind} Address 2`,
    `${kind} City`,
    `${kind} Region Code`,
    `${kind} Postal Code`,
    `${kind} Country Code`,
  ]),
  'Note',
  'Tags',
  'Cancelled At',
  'Test',
  'Item',
  'Item Variant',
  'Item SKU',
  'Item Quantity',
  'Item Price',
  'Item Discount',
  'Item Tax',
  'Item Total',
  'Item Fulfilled',
  'Item Refunded',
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

export const CustomerExportFilters = z
  .object({
    q: z.string().trim().min(1).max(255).optional(),
    state: z.enum(CUSTOMER_LISTED_STATES).optional(),
    marketing: z.enum(['subscribed', 'not_subscribed']).optional(),
    tag: z.string().trim().min(1).max(CUSTOMER_TAG_MAX_LENGTH).optional(),
    segmentId: typeIdSchema('segment').optional(),
  })
  .meta({
    id: 'CustomerExportFilters',
    description: 'The customer list’s filters (`listCustomers`); none exports every customer.',
  });

const OrderExportFilters = z
  .object({
    q: z.string().trim().min(1).max(255).optional(),
    status: z.enum(ORDER_STATUS_VALUES).optional(),
    financialStatus: z.enum(ORDER_FINANCIAL_STATUS_VALUES).optional(),
    fulfillmentStatus: z.enum(ORDER_FULFILLMENT_STATUS_VALUES).optional(),
    tag: z.string().trim().min(1).max(ORDER_TAG_MAX_LENGTH).optional(),
    customerId: CustomerId.optional(),
    placedFrom: z.iso.datetime({ offset: true }).optional(),
    placedBefore: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({
    id: 'OrderExportFilters',
    description: 'The order list’s filters (`listOrders`); none exports every order.',
  });

const AuditExportFilters = z.object(auditFilterShape).meta({
  id: 'AuditExportFilters',
  description: 'The audit log’s filters (`listAuditLog`); none exports all of it.',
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

/** The most columns one import may map by hand. */
const IMPORT_COLUMNS_MAX = 256;

const importOrigin = {
  source: z
    .enum(IMPORT_SOURCES)
    .default('storebuilder')
    .meta({
      description:
        'Where the file comes from: the platform’s own CSV format, or the export of another ' +
        'platform, whose rows are turned into products or customers of this one.',
    }),
  columns: z
    // Verified boundary: the list holds every import field.
    .record(
      z.string().trim().min(1).max(255),
      z.enum(IMPORT_FIELDS as readonly [ImportField, ...ImportField[]]).nullable(),
    )
    .refine((columns) => Object.keys(columns).length <= IMPORT_COLUMNS_MAX, {
      error: `At most ${String(IMPORT_COLUMNS_MAX)} columns.`,
    })
    .optional()
    .meta({
      description:
        'What columns of the file are read as, by their name in it, where that differs from what ' +
        'the source calls them; `null` leaves a column out.',
    }),
};

/** The most products one edit may name; more are found by filters. */
export const PRODUCT_EDIT_IDS_MAX = 250;

/** A price ten times what it was, at the most. */
const PRICE_CHANGE_BPS_MAX = 90_000;

const Amount = z.object({ amount: z.int().nonnegative() });

const PriceChange = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('set'), price: Amount }),
    z.object({
      kind: z.literal('by_amount'),
      amount: z.int().meta({ description: 'In minor units; below zero to lower the price.' }),
    }),
    z.object({
      kind: z.literal('by_percentage'),
      percentageBps: z.int().min(-10_000).max(PRICE_CHANGE_BPS_MAX).meta({
        description: 'In hundredths of a percent: `-1500` is 15% less.',
      }),
    }),
  ])
  .meta({ id: 'PriceChange' });

const EditedText = z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH).nullable();
const EditedTags = z
  .array(z.string().trim().min(1).max(PRODUCT_TEXT_MAX_LENGTH))
  .min(1)
  .max(PRODUCT_TAGS_MAX);

export const ProductEditChanges = z
  .strictObject({
    status: z.enum(PRODUCT_STATUSES).optional(),
    vendor: EditedText.optional().meta({ description: '`null` clears it.' }),
    productType: EditedText.optional().meta({ description: '`null` clears it.' }),
    addTags: EditedTags.optional(),
    removeTags: EditedTags.optional().meta({ description: 'Matched case aside.' }),
    price: PriceChange.optional().meta({ description: 'Of every variant.' }),
    compareAtPrice: z.enum(['clear', 'previous_price']).optional().meta({
      description:
        'Of every variant: none, or the price it had before this edit, as for the start of a sale.',
    }),
  })
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
    error: 'Change something.',
  })
  .refine(
    ({ compareAtPrice, price }) => compareAtPrice !== 'previous_price' || price !== undefined,
    {
      error: 'Change the price too, or the two would be the same.',
      path: ['compareAtPrice'],
    },
  )
  .meta({ id: 'ProductEditChanges' });

export const CreateBulkJobRequest = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('product_import'),
      file: ImportFile,
      dryRun: z.boolean().default(false).meta({
        description: 'Check every row, products and images included, and change nothing.',
      }),
      ...importOrigin,
      amountsIn: z
        .enum(['currency', 'toman'])
        .default('currency')
        .meta({
          description:
            'What the prices of the file are in: the store’s currency, or toman, ten rials each, ' +
            'for a store that sells in rials (`IRR`).',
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
    // Named, as every kind added from here on: the contract diff then sees that they are new, and
    // compares the others with what they were.
    z
      .object({
        kind: z.literal('customer_import'),
        file: ImportFile,
        dryRun: z.boolean().default(false),
        ...importOrigin,
      })
      .meta({ id: 'CreateCustomerImportRequest' }),
    z
      .object({
        kind: z.literal('customer_export'),
        filters: CustomerExportFilters.default({}),
      })
      .meta({ id: 'CreateCustomerExportRequest' }),
    z
      .object({
        kind: z.literal('order_export'),
        filters: OrderExportFilters.default({}),
      })
      .meta({ id: 'CreateOrderExportRequest' }),
    z
      .object({
        kind: z.literal('audit_export'),
        filters: AuditExportFilters.default({}),
      })
      .meta({ id: 'CreateAuditExportRequest' }),
    z
      .object({
        kind: z.literal('product_edit'),
        products: z
          .union([
            z.object({ ids: z.array(ProductId).min(1).max(PRODUCT_EDIT_IDS_MAX) }),
            z.object({ filters: ProductExportFilters }),
          ])
          .meta({
            description:
              'These products, or those the product list’s filters find; no filters are every ' +
              'product. Products made after the job are left alone.',
          }),
        changes: ProductEditChanges,
      })
      .meta({
        id: 'CreateProductEditRequest',
        description:
          'The same changes to many products (CAT-006), each written on its own: the error ' +
          'report names those that could not be changed.',
      }),
    z.object({ kind: z.literal('store_export') }).meta({
      id: 'CreateStoreExportRequest',
      description:
        'Everything the store holds as one ZIP: the CSV files of the other exports, every other ' +
        'record as JSON in `data/`, and the original files of the media library in `media/`. ' +
        'Without passwords, tokens and the credentials of payment providers.',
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
      'Products, levels or customers by outcome, after the kind of import; an export counts ' +
      'what it wrote as `created`. A dry run counts what an import would do.',
  });

export const BulkJob = z
  .object({
    id: BulkJobId,
    kind: z.enum(BULK_JOB_KINDS),
    status: z.enum(BULK_JOB_STATUSES),
    dryRun: z.boolean(),
    filename: z.string().nullable().meta({ description: 'The imported file’s name.' }),
    source: z
      .enum(IMPORT_SOURCES)
      .nullable()
      .meta({ description: 'Where an import’s file comes from; `null` for an export.' }),
    filters: z.record(z.string(), z.string()).meta({ description: 'What an export selected.' }),
    progress: z.object({
      current: z.int().nonnegative(),
      total: z.int().nonnegative().nullable().meta({ description: 'Unknown until counted.' }),
    }),
    summary: BulkJobSummary,
    issueCount: z.int().nonnegative().meta({ description: 'Lines of the error report.' }),
    failureReason: z.enum(BULK_JOB_FAILURES).nullable(),
    cancelRequested: z.boolean(),
    result: Download.meta({
      description:
        'Once it succeeded: an export’s file; for products imported from WooCommerce, the ' +
        'redirects from their old addresses, as `importRedirects` takes them.',
    }),
    errorReport: Download.meta({
      description:
        'An import’s rows that failed, with why, and what of another platform’s file was not ' +
        'carried over.',
    }),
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
    'An export or an edit is queued at once (`queued`). An import waits for its file (`awaiting_file`): ' +
    'upload it to `upload`, then call `startBulkJob`. Besides `products:read`, the kind needs ' +
    '`products:write` (product import and product edit), `inventory:write` (inventory import), ' +
    '`inventory:read` (inventory export), `customers:write` (customer import) or ' +
    '`customers:export` (customer export), `orders:read` (order export) or `audit:read` (audit ' +
    'log export). An export of the whole store (`store_export`) needs all of the reading ones, ' +
    '`customers:export` included. Without them the answer is `403`.',
  tags,
  permission: 'products:read',
  audit: 'bulk_job.created',
  // An export, that is: an import waits for a start that is refused.
  worksWhile: 'closed',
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
    'need `inventory:read`, customer imports `customers:write`, exports `customers:export`).',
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
  worksWhile: 'closed',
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
