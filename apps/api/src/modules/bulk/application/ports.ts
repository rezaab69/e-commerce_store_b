// What the bulk module's use cases need (engineering standards §4): its repository, the files of
// its jobs in object storage, its queue, the hardened fetcher for images, and the catalog, media
// and inventory modules through their public interfaces. Adapters live in infrastructure/; the
// tests use in-memory ones (test-support/testbed.ts).
import type { ImportMapping, ImportSource } from '@sb/contracts';
import type { PriceChange } from '@sb/pricing';
import type { AppError, Clock, CurrencyCode, IdGenerator, Result, Uuid } from '@sb/core';

import type { CustomerTransfer } from '../../customers/index.ts';
import type { AuditTrail } from '../../audit/index.ts';
import type { OrderTransfer } from '../../orders/index.ts';
import type {
  ExportedProduct,
  ExportFilters,
  ImportOutcome,
  ProductImport,
} from '../../catalog/index.ts';
import type { ImageRefusal, ImportedImage, MediaFile } from '../../media/index.ts';
import type { StoreArchive } from './archived-tables.ts';

export type BulkJobKind =
  | 'product_import'
  | 'product_export'
  | 'inventory_import'
  | 'inventory_export'
  | 'customer_import'
  | 'customer_export'
  | 'order_export'
  | 'audit_export'
  | 'store_export'
  | 'product_edit';

export type BulkJobStatus =
  'awaiting_file' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type BulkFailure =
  | 'file_missing'
  | 'file_too_large'
  | 'not_csv'
  | 'invalid_header'
  | 'too_many_rows'
  | 'internal_error';

export interface BulkSummary {
  readonly created: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly failed: number;
}

export const EMPTY_SUMMARY: BulkSummary = Object.freeze({
  created: 0,
  updated: 0,
  unchanged: 0,
  failed: 0,
});

/** A row the import could not take, for the error report. */
export interface RowIssue {
  readonly line: number;
  /** The product's handle, the row's SKU or variant, the customer's email: what finds the row. */
  readonly item: string;
  readonly column: string | null;
  readonly message: string;
}

/** What the job was asked. */
export interface BulkParams {
  /** An import's file. */
  readonly filename?: string;
  readonly byteSize?: number;
  /** Where an import's file comes from; the platform's own format when it is left out. */
  readonly source?: ImportSource;
  /** What columns are read as, where the merchant chose. */
  readonly columns?: ImportMapping;
  /** What the prices of a product import are in, other than the store's currency. */
  readonly amountsIn?: 'toman';
  /** An export's filters, as the request gave them. */
  readonly filters?: Readonly<Record<string, string>>;
  /** An inventory export's location. */
  readonly locationId?: Uuid;
  /** The products an edit names, when `filters` do not find them. */
  readonly productIds?: readonly Uuid[];
  readonly changes?: ProductEdit;
}

/** What an edit does to each of its products. */
export interface ProductEdit {
  readonly status?: 'draft' | 'active' | 'archived' | undefined;
  readonly vendor?: string | null | undefined;
  readonly productType?: string | null | undefined;
  readonly addTags?: readonly string[] | undefined;
  readonly removeTags?: readonly string[] | undefined;
  readonly price?: PriceChange | undefined;
  readonly compareAtPrice?: 'clear' | 'previous_price' | undefined;
}

export interface BulkJobRecord {
  readonly id: Uuid;
  readonly kind: BulkJobKind;
  readonly status: BulkJobStatus;
  readonly dryRun: boolean;
  readonly params: BulkParams;
  readonly inputKey: string | null;
  readonly resultKey: string | null;
  readonly errorReportKey: string | null;
  readonly progressCurrent: number;
  readonly progressTotal: number | null;
  readonly position: string | null;
  readonly summary: BulkSummary;
  readonly issueCount: number;
  readonly failureReason: BulkFailure | null;
  readonly cancelRequestedAt: Date | null;
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
}

export interface NewBulkJob {
  readonly id: Uuid;
  readonly kind: BulkJobKind;
  readonly status: 'awaiting_file' | 'queued';
  readonly dryRun: boolean;
  readonly params: BulkParams;
  readonly inputKey: string | null;
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
}

/** What a step of a running job adds to it. */
export interface BulkProgress {
  /** The new position: rows read, or items written. */
  readonly current: number;
  readonly total?: number | null;
  readonly position?: string;
  readonly summary: BulkSummary;
  readonly issues: readonly RowIssue[];
}

export type BulkJobChanges = Partial<
  Pick<
    BulkJobRecord,
    | 'status'
    | 'resultKey'
    | 'errorReportKey'
    | 'progressCurrent'
    | 'progressTotal'
    | 'summary'
    | 'failureReason'
    | 'cancelRequestedAt'
    | 'startedAt'
    | 'finishedAt'
  >
>;

/** The jobs of the current unit's store. */
export interface BulkJobRepository {
  insert(job: NewBulkJob): Promise<BulkJobRecord>;
  find(id: Uuid): Promise<BulkJobRecord | null>;
  /** The job, locked until the unit ends (`FOR UPDATE`). */
  lock(id: Uuid): Promise<BulkJobRecord | null>;
  /** Newest first, of the given kinds, after `after`. */
  list(query: {
    readonly kinds: readonly BulkJobKind[];
    readonly after: { readonly createdAt: Date; readonly id: Uuid } | null;
    readonly limit: number;
  }): Promise<readonly BulkJobRecord[]>;
  update(id: Uuid, changes: BulkJobChanges, now: Date): Promise<BulkJobRecord>;
  /**
   * Moves the job on: its position, summary and issues; issues past the cap are counted but not
   * kept. Returns the job as it now is, so the runner sees a cancellation.
   */
  advance(id: Uuid, progress: BulkProgress, now: Date): Promise<BulkJobRecord>;
  /** The issues kept, in the order they were found. */
  issues(id: Uuid): Promise<readonly RowIssue[]>;
  /** Waits for the store's other claims to finish: claims are one at a time per store. */
  lockClaims(): Promise<void>;
  runningCount(): Promise<number>;
  /** Jobs created before `before`, oldest first. */
  createdBefore(before: Date, limit: number): Promise<readonly BulkJobRecord[]>;
  /** Queued jobs that have waited since before `before`: their run may never have been enqueued. */
  queuedSince(before: Date): Promise<readonly BulkJobRecord[]>;
  /** Running jobs that have not moved since `before`: their worker is gone. */
  stalledSince(before: Date): Promise<readonly BulkJobRecord[]>;
  removeAll(ids: readonly Uuid[]): Promise<void>;
}

/** Writes a file as it is produced; nothing is stored until `finish`. */
export interface FileWriter {
  write(bytes: Uint8Array): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
}

/** The job files in object storage. */
export interface BulkFiles {
  uploadTarget(
    key: string,
    byteSize: number,
    expiresInSeconds: number,
  ): Promise<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }>;
  downloadUrl(key: string, filename: string, expiresInSeconds: number): Promise<string>;
  /** The file's size and bytes as they arrive; `null` if absent. */
  open(
    key: string,
  ): Promise<{ readonly byteSize: number; readonly body: AsyncIterable<Uint8Array> } | null>;
  writer(key: string): FileWriter;
  remove(keys: readonly string[]): Promise<void>;
}

/** Runs jobs in the worker. */
export interface BulkQueue {
  /** Inside a unit: runs the job once the unit has committed. */
  run(jobId: Uuid): Promise<void>;
  /** Outside a unit: runs the job again after `delayMs`, for the store's cap. */
  runLater(storeId: Uuid, jobId: Uuid, delayMs: number): Promise<void>;
}

/** Why an image could not be fetched or used. */
type FetchRefusal = string;

/** Fetches images through the hardened outbound fetcher (security §6.5). */
export interface ImageFetcher {
  fetch(url: string): Promise<Result<Uint8Array, FetchRefusal>>;
}

/** The catalog, through its public interface. */
interface BulkCatalog {
  importProduct(storeId: Uuid, product: ProductImport): Promise<Result<ImportOutcome, AppError>>;
  exportPage(
    filters: ExportFilters,
    after: { readonly value: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly ExportedProduct[]>;
}

/** The media library, through its public interface. */
export interface BulkMedia {
  checkImage(bytes: Uint8Array): Result<void, ImageRefusal>;
  /** In a unit: the ready image with these bytes. */
  findByContent(bytes: Uint8Array): Promise<Uuid | null>;
  /** In a unit: those of `ids` that are ready images of the store. */
  readyImages(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
  /** In a unit: the files of the library that are ready, after `after`, in the order of their ids. */
  filesPage(
    after: Uuid | null,
    limit: number,
  ): Promise<{ readonly files: readonly MediaFile[]; readonly last: Uuid | null }>;
  /** Outside a unit: opens its own. */
  importImage(
    storeId: Uuid,
    file: {
      readonly bytes: Uint8Array;
      readonly filename: string;
      readonly alt?: string | null;
    },
    inStore: InStore,
  ): Promise<Result<ImportedImage, ImageRefusal>>;
}

export interface BulkLocation {
  readonly id: Uuid;
  readonly name: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
}

export interface BulkLevel {
  readonly variantId: Uuid;
  readonly productTitle: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly onHand: number;
  readonly committed: number;
  readonly available: number;
}

/** Inventory, through its public interface; every method runs in the open unit. */
export interface BulkInventory {
  locations(): Promise<readonly BulkLocation[]>;
  /** The live variants with each SKU. */
  variantsBySku(skus: readonly string[]): Promise<ReadonlyMap<string, readonly Uuid[]>>;
  /** Those of `ids` that are live variants. */
  liveVariants(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
  /** Sets a tracked variant's on hand at the location, as a correction by `userId`. */
  setOnHand(
    locationId: Uuid,
    variantId: Uuid,
    onHand: number,
    userId: Uuid | null,
  ): Promise<Result<'changed' | 'unchanged', string>>;
  /** The levels at the location after variant `after`, in variant order. */
  levels(
    locationId: Uuid,
    after: Uuid | null,
    limit: number,
  ): Promise<{ readonly levels: readonly BulkLevel[]; readonly last: Uuid | null }>;
}

/** The store's currency, and how many decimals its amounts have. */
export interface StoreCurrency {
  of(storeId: Uuid): Promise<CurrencyCode>;
  exponentOf(storeId: Uuid): Promise<number>;
}

/** Runs one step in a unit of work of the job's store; see `SteppedTenantJobProcessor`. */
export type InStore = <T>(fn: () => Promise<T>) => Promise<T>;

export interface BulkDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly jobs: () => BulkJobRepository;
  readonly files: BulkFiles;
  readonly queue: BulkQueue;
  readonly fetcher: ImageFetcher;
  readonly catalog: BulkCatalog;
  readonly media: BulkMedia;
  readonly inventory: BulkInventory;
  /** Customers, through their public interface; in the open unit. */
  readonly customers: Pick<CustomerTransfer, 'importCustomer' | 'exportPage'>;
  readonly orders: Pick<OrderTransfer, 'exportPage'>;
  readonly audit: Pick<AuditTrail, 'page'>;
  readonly currency: StoreCurrency;
  readonly archive: Pick<StoreArchive, 'tables'>;
}
