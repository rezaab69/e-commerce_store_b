// Imports and exports in the Admin API (API design §6.2, §10.2; CAT-008, INV-006). The tenant
// interceptor admits the caller to the store, checks `products:read` and opens the store's unit of
// work (P1.3.1, P1.4.2); the use cases check the permission of each kind of job.
import { Controller, Inject } from '@nestjs/common';
import {
  cancelBulkJob,
  createBulkJob,
  getBulkJob,
  listBulkJobs,
  type RouteInput,
  type RouteReplyBody,
  startBulkJob,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import type { PriceChange } from '@sb/pricing';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { permits, type StoreContext } from '../../../runtime/tenant/store-context.ts';
import type {
  BulkActor,
  BulkJobUseCases,
  BulkJobView,
  CreateRequest,
  Download,
} from '../application/jobs.ts';
import { BULK_JOB_USE_CASES } from '../bulk.tokens.ts';

type JobBody = RouteReplyBody<typeof getBulkJob, 200>;

const SORT_KEY = 'createdAt:desc';
const POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

function jobIdOf(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.bulkJob, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Bulk job'));
  return decoded.value;
}

function actorOf(store: StoreContext): BulkActor {
  return {
    userId: store.actor.kind === 'user' ? store.actor.userId : null,
    // Verified boundary: the use cases ask only for permissions of the catalog.
    may: (permission) => permits(store, permission as Parameters<typeof permits>[1]),
  };
}

function download(file: Download | null) {
  return file === null
    ? null
    : { url: file.url, filename: file.filename, expiresAt: file.expiresAt.toISOString() };
}

function jobBody(job: BulkJobView): JobBody {
  const { locationId } = job.params;
  const filters: Record<string, string> = {
    ...job.params.filters,
    ...(locationId === undefined
      ? {}
      : { locationId: encodeTypeId(ID_PREFIXES.location, locationId) }),
  };
  return {
    id: encodeTypeId(ID_PREFIXES.bulkJob, job.id),
    kind: job.kind,
    status: job.status,
    dryRun: job.dryRun,
    filename: job.params.filename ?? null,
    source: job.kind.endsWith('_import') ? (job.params.source ?? 'storebuilder') : null,
    filters,
    progress: { current: job.progressCurrent, total: job.progressTotal },
    summary: { ...job.summary },
    issueCount: job.issueCount,
    failureReason: job.failureReason,
    cancelRequested: job.cancelRequestedAt !== null,
    result: download(job.result),
    errorReport: download(job.errorReport),
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

function textsOf(filters: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filters).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function productIdOf(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.product, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Product'));
  return decoded.value;
}

type EditBody = Extract<RouteInput<typeof createBulkJob>['body'], { kind: 'product_edit' }>;

function priceChangeOf(price: NonNullable<EditBody['changes']['price']>): PriceChange {
  switch (price.kind) {
    case 'set':
      return { kind: 'set', amount: price.price.amount };
    case 'by_amount':
      return price;
    case 'by_percentage':
      return { kind: price.kind, bps: price.percentageBps };
  }
}

function createRequestOf(body: RouteInput<typeof createBulkJob>['body']): CreateRequest {
  switch (body.kind) {
    case 'inventory_import':
      return { kind: body.kind, file: body.file, dryRun: body.dryRun };
    case 'customer_import':
    case 'product_import':
      return {
        kind: body.kind,
        file: body.file,
        dryRun: body.dryRun,
        source: body.source,
        columns: body.columns,
        ...(body.kind === 'product_import' ? { amountsIn: body.amountsIn } : {}),
      };
    case 'product_export':
    case 'customer_export':
    case 'order_export':
    case 'audit_export':
      return { kind: body.kind, filters: textsOf(body.filters) };
    case 'store_export':
      return { kind: body.kind };
    case 'product_edit': {
      const { price, ...changes } = body.changes;
      return {
        kind: body.kind,
        products:
          'ids' in body.products
            ? { ids: body.products.ids.map(productIdOf) }
            : { filters: textsOf(body.products.filters) },
        changes: { ...changes, ...(price === undefined ? {} : { price: priceChangeOf(price) }) },
      };
    }
    case 'inventory_export': {
      if (body.locationId === undefined) return { kind: 'inventory_export', locationId: null };
      const location = decodeTypeId(ID_PREFIXES.location, body.locationId);
      if (!location.ok) throw new AppErrorException(notFoundError('Location'));
      return { kind: 'inventory_export', locationId: location.value };
    }
  }
}

@Controller()
export class BulkController {
  readonly #useCases: BulkJobUseCases;

  constructor(@Inject(BULK_JOB_USE_CASES) useCases: BulkJobUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(createBulkJob)
  async createBulkJob(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createBulkJob>,
  ): Promise<RouteReplyBody<typeof createBulkJob, 201>> {
    const created = orProblem(
      await this.#useCases.createBulkJob.execute(
        store.storeId,
        actorOf(store),
        createRequestOf(body),
      ),
    );
    noteAudit({
      kind: created.job.kind,
      dryRun: created.job.dryRun,
      ...(created.job.params.filename === undefined
        ? {}
        : { filename: created.job.params.filename }),
    });
    return {
      job: jobBody(created.job),
      upload:
        created.upload === null
          ? null
          : {
              method: 'PUT',
              url: created.upload.url,
              headers: { ...created.upload.headers },
              expiresAt: created.upload.expiresAt.toISOString(),
            },
    };
  }

  @Endpoint(startBulkJob)
  async startBulkJob(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof startBulkJob>,
  ): Promise<JobBody> {
    const job = orProblem(
      await this.#useCases.startBulkJob.execute(actorOf(store), jobIdOf(params.jobId)),
    );
    noteAudit({ kind: job.kind });
    return jobBody(job);
  }

  @Endpoint(listBulkJobs)
  async listBulkJobs(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listBulkJobs>,
  ): Promise<RouteReplyBody<typeof listBulkJobs, 200>> {
    const after = orProblem(decodeCursor(query.cursor, SORT_KEY, POSITION));
    const jobs = await this.#useCases.listBulkJobs.execute(actorOf(store), {
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
    });
    const listed = pageOf(jobs, query.limit, SORT_KEY, (job) => [
      job.createdAt.toISOString(),
      job.id,
    ]);
    return { data: listed.data.map(jobBody), page: listed.page };
  }

  @Endpoint(getBulkJob)
  async getBulkJob(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getBulkJob>,
  ): Promise<JobBody> {
    return jobBody(
      orProblem(await this.#useCases.getBulkJob.execute(actorOf(store), jobIdOf(params.jobId))),
    );
  }

  @Endpoint(cancelBulkJob)
  async cancelBulkJob(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof cancelBulkJob>,
  ): Promise<JobBody> {
    const job = orProblem(
      await this.#useCases.cancelBulkJob.execute(actorOf(store), jobIdOf(params.jobId)),
    );
    noteAudit({ kind: job.kind });
    return jobBody(job);
  }
}
