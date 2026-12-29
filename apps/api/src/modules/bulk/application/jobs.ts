// The bulk job use cases of the Admin API (CAT-008, INV-006; API design §6.2): starting an import
// or export, confirming an import's upload, reading jobs and cancelling them. They run in the
// store's unit of work, which the tenant interceptor opened after checking `products:read`; each
// kind then needs its own permission. Jobs run in the worker once the unit has committed.
import { type ImportMapping, type ImportSource, STORE_EXPORT_PERMISSIONS } from '@sb/contracts';
import { type AppError, appError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { jobFileKey } from './files.ts';
import type {
  BulkDependencies,
  BulkJobKind,
  BulkJobRecord,
  BulkJobStatus,
  BulkParams,
  ProductEdit,
} from './ports.ts';

/** What the request-side use cases need; the worker's runners need the rest. */
export type JobDependencies = Pick<BulkDependencies, 'clock' | 'ids' | 'jobs' | 'files' | 'queue'>;

/** Who asks: the signed-in user and what their role allows. */
export interface BulkActor {
  readonly userId: Uuid | null;
  may(permission: string): boolean;
}

/** The permissions to start each kind of job. */
const PERMISSIONS_TO_CREATE: Readonly<Record<BulkJobKind, readonly string[]>> = Object.freeze({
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
});

/**
 * The permission to see each kind of job, besides the route's `products:read`. The files of
 * customer jobs hold their contact details: seeing one takes what starting it takes.
 */
const PERMISSIONS_TO_SEE: Readonly<Record<BulkJobKind, readonly string[]>> = Object.freeze({
  product_import: ['products:read'],
  product_edit: ['products:read'],
  product_export: ['products:read'],
  inventory_import: ['inventory:read'],
  inventory_export: ['inventory:read'],
  customer_import: ['customers:write'],
  customer_export: ['customers:export'],
  order_export: ['orders:read'],
  audit_export: ['audit:read'],
  store_export: STORE_EXPORT_PERMISSIONS,
});

const KINDS: readonly BulkJobKind[] = [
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
];

/** Upload slots and download links are valid this long. */
const LINK_SECONDS = 15 * 60;

const JOB_NOT_FOUND = notFoundError('Bulk job');

const FINISHED: ReadonlySet<BulkJobStatus> = new Set(['succeeded', 'failed', 'cancelled']);

function forbidden(permission: string): AppError {
  return appError('forbidden', 'Your role in this store does not allow this.', {
    meta: { permission },
  });
}

/** The first of `permissions` that the actor does not have. */
function missing(actor: BulkActor, permissions: readonly string[]): string | undefined {
  return permissions.find((permission) => !actor.may(permission));
}

function conflict(message: string): AppError {
  return appError('conflict', message);
}

export interface Download {
  readonly url: string;
  readonly filename: string;
  readonly expiresAt: Date;
}

export interface BulkJobView extends BulkJobRecord {
  readonly result: Download | null;
  readonly errorReport: Download | null;
}

export type ImportKind = 'product_import' | 'inventory_import' | 'customer_import';

export type CreateRequest =
  | {
      readonly kind: ImportKind;
      readonly file: { readonly filename: string; readonly byteSize: number };
      readonly dryRun: boolean;
      readonly source?: ImportSource;
      readonly columns?: ImportMapping | undefined;
      readonly amountsIn?: 'currency' | 'toman';
    }
  | {
      readonly kind: 'product_export' | 'customer_export' | 'order_export' | 'audit_export';
      readonly filters: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'inventory_export'; readonly locationId: Uuid | null }
  | { readonly kind: 'store_export' }
  | {
      readonly kind: 'product_edit';
      readonly products:
        { readonly ids: readonly Uuid[] } | { readonly filters: Readonly<Record<string, string>> };
      readonly changes: ProductEdit;
    };

interface CreatedJob {
  readonly job: BulkJobView;
  readonly upload: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly expiresAt: Date;
  } | null;
}

const EXPORTED: Readonly<Record<BulkJobKind, string>> = Object.freeze({
  product_import: 'products',
  product_edit: 'products',
  product_export: 'products',
  inventory_import: 'inventory',
  inventory_export: 'inventory',
  customer_import: 'customers',
  customer_export: 'customers',
  order_export: 'orders',
  audit_export: 'audit-log',
  store_export: 'store',
});

/** The name a file is downloaded as. */
function downloadName(job: BulkJobRecord, file: 'result' | 'errors'): string {
  const day = job.createdAt.toISOString().slice(0, 10);
  if (file === 'errors') {
    const base = (job.params.filename ?? job.kind).replace(/\.csv$/iu, '');
    return `${base}-errors.csv`;
  }
  // What an import leaves behind is the redirects from the products' old addresses.
  if (job.kind === 'product_import') return `redirects-${day}.csv`;
  const extension = job.kind === 'store_export' ? 'zip' : 'csv';
  return `${EXPORTED[job.kind]}-${day}.${extension}`;
}

abstract class BulkUseCase {
  protected readonly deps: JobDependencies;

  constructor(deps: JobDependencies) {
    this.deps = deps;
  }

  protected async view(job: BulkJobRecord): Promise<BulkJobView> {
    const expiresAt = new Date(this.deps.clock.now().getTime() + LINK_SECONDS * 1_000);
    const link = async (
      key: string | null,
      file: 'result' | 'errors',
    ): Promise<Download | null> => {
      if (key === null) return null;
      const filename = downloadName(job, file);
      return {
        url: await this.deps.files.downloadUrl(key, filename, LINK_SECONDS),
        filename,
        expiresAt,
      };
    };
    return {
      ...job,
      result: job.status === 'succeeded' ? await link(job.resultKey, 'result') : null,
      errorReport: await link(job.errorReportKey, 'errors'),
    };
  }

  /** The job, when the actor may see its kind; otherwise not found. */
  protected async visible(
    actor: BulkActor,
    jobId: Uuid,
    lock: boolean,
  ): Promise<Result<BulkJobRecord, AppError>> {
    const jobs = this.deps.jobs();
    const job = lock ? await jobs.lock(jobId) : await jobs.find(jobId);
    if (job === null || missing(actor, PERMISSIONS_TO_SEE[job.kind]) !== undefined) {
      return { ok: false, error: JOB_NOT_FOUND };
    }
    return ok(job);
  }
}

class CreateBulkJob extends BulkUseCase {
  async execute(
    storeId: Uuid,
    actor: BulkActor,
    request: CreateRequest,
  ): Promise<Result<CreatedJob, AppError>> {
    const permission = missing(actor, PERMISSIONS_TO_CREATE[request.kind]);
    if (permission !== undefined) return { ok: false, error: forbidden(permission) };
    const now = this.deps.clock.now();
    const id = this.deps.ids.next();
    const isImport = 'file' in request;
    let params: BulkParams;
    switch (request.kind) {
      case 'product_import':
      case 'inventory_import':
      case 'customer_import':
        params = {
          filename: request.file.filename,
          byteSize: request.file.byteSize,
          ...(request.source === undefined || request.source === 'storebuilder'
            ? {}
            : { source: request.source }),
          ...(request.columns === undefined ? {} : { columns: request.columns }),
          ...(request.amountsIn === 'toman' ? { amountsIn: request.amountsIn } : {}),
        };
        break;
      case 'product_export':
      case 'customer_export':
      case 'order_export':
      case 'audit_export':
        params = { filters: request.filters };
        break;
      case 'inventory_export':
        params = request.locationId === null ? {} : { locationId: request.locationId };
        break;
      case 'store_export':
        params = {};
        break;
      case 'product_edit':
        params = {
          ...('ids' in request.products
            ? { productIds: [...new Set(request.products.ids)] }
            : { filters: request.products.filters }),
          changes: request.changes,
        };
        break;
    }
    const inputKey = isImport ? jobFileKey(storeId, id, 'input') : null;
    const job = await this.deps.jobs().insert({
      id,
      kind: request.kind,
      status: isImport ? 'awaiting_file' : 'queued',
      dryRun: isImport && request.dryRun,
      params,
      inputKey,
      createdBy: actor.userId,
      createdAt: now,
    });
    if (inputKey === null) {
      await this.deps.queue.run(id);
      return ok({ job: await this.view(job), upload: null });
    }
    const target = await this.deps.files.uploadTarget(inputKey, params.byteSize ?? 0, LINK_SECONDS);
    return ok({
      job: await this.view(job),
      upload: { ...target, expiresAt: new Date(now.getTime() + LINK_SECONDS * 1_000) },
    });
  }
}

class StartBulkJob extends BulkUseCase {
  /** Queues an import whose file was uploaded; the worker finds out whether it was. */
  async execute(actor: BulkActor, jobId: Uuid): Promise<Result<BulkJobView, AppError>> {
    const found = await this.visible(actor, jobId, true);
    if (!found.ok) return found;
    const job = found.value;
    const permission = missing(actor, PERMISSIONS_TO_CREATE[job.kind]);
    if (permission !== undefined) return { ok: false, error: forbidden(permission) };
    if (job.status !== 'awaiting_file') {
      return { ok: false, error: conflict('The job is not waiting for its file.') };
    }
    const queued = await this.deps
      .jobs()
      .update(jobId, { status: 'queued' }, this.deps.clock.now());
    await this.deps.queue.run(jobId);
    return ok(await this.view(queued));
  }
}

class GetBulkJob extends BulkUseCase {
  async execute(actor: BulkActor, jobId: Uuid): Promise<Result<BulkJobView, AppError>> {
    const found = await this.visible(actor, jobId, false);
    return found.ok ? ok(await this.view(found.value)) : found;
  }
}

class ListBulkJobs extends BulkUseCase {
  /** Newest first, of the kinds the actor may see; `limit` rows, one more than the page. */
  async execute(
    actor: BulkActor,
    query: {
      readonly after: { readonly createdAt: Date; readonly id: Uuid } | null;
      readonly limit: number;
    },
  ): Promise<readonly BulkJobView[]> {
    const kinds = KINDS.filter((kind) => missing(actor, PERMISSIONS_TO_SEE[kind]) === undefined);
    if (kinds.length === 0) return [];
    const jobs = await this.deps.jobs().list({ kinds, ...query });
    const views: BulkJobView[] = [];
    for (const job of jobs) views.push(await this.view(job));
    return views;
  }
}

class CancelBulkJob extends BulkUseCase {
  /**
   * A job that has not started ends now; a running one is asked to stop, which it does after the
   * product or rows it is writing. A finished job answers 409.
   */
  async execute(actor: BulkActor, jobId: Uuid): Promise<Result<BulkJobView, AppError>> {
    const found = await this.visible(actor, jobId, true);
    if (!found.ok) return found;
    const job = found.value;
    if (FINISHED.has(job.status)) {
      return { ok: false, error: conflict('The job has finished already.') };
    }
    const now = this.deps.clock.now();
    const changed =
      job.status === 'running'
        ? await this.deps
            .jobs()
            .update(jobId, { cancelRequestedAt: job.cancelRequestedAt ?? now }, now)
        : await this.deps
            .jobs()
            .update(jobId, { status: 'cancelled', cancelRequestedAt: now, finishedAt: now }, now);
    return ok(await this.view(changed));
  }
}

export interface BulkJobUseCases {
  readonly createBulkJob: CreateBulkJob;
  readonly startBulkJob: StartBulkJob;
  readonly getBulkJob: GetBulkJob;
  readonly listBulkJobs: ListBulkJobs;
  readonly cancelBulkJob: CancelBulkJob;
}

export function createBulkJobUseCases(deps: JobDependencies): BulkJobUseCases {
  return {
    createBulkJob: new CreateBulkJob(deps),
    startBulkJob: new StartBulkJob(deps),
    getBulkJob: new GetBulkJob(deps),
    listBulkJobs: new ListBulkJobs(deps),
    cancelBulkJob: new CancelBulkJob(deps),
  };
}
