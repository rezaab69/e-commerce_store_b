// `BulkJobRepository` on PostgreSQL (data model §4; P2-WP7): the store's jobs in `bulk_jobs`,
// under row-level security. A job's issues are a JSON array in its row, kept up to 10,000; reading
// a job leaves them out and counts them. Claims of a store wait for each other on a transaction-
// scoped advisory lock, so two workers never both see room under the store's cap.
import type { Uuid } from '@sb/core';
import { bulkJobs } from '@sb/db';
import { and, asc, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  BulkFailure,
  BulkJobChanges,
  BulkJobKind,
  BulkJobRecord,
  BulkJobRepository,
  BulkParams,
  BulkProgress,
  BulkSummary,
  NewBulkJob,
  RowIssue,
} from '../application/ports.ts';

/** Issues past this many are counted in the summary but not kept for the report. */
const ISSUES_KEPT = 10_000;

/** Every column but the issues, which only the report reads, and their count. */
const COLUMNS = {
  id: bulkJobs.id,
  kind: bulkJobs.kind,
  status: bulkJobs.status,
  dryRun: bulkJobs.dryRun,
  params: bulkJobs.params,
  inputKey: bulkJobs.inputKey,
  resultKey: bulkJobs.resultKey,
  errorReportKey: bulkJobs.errorReportKey,
  progressCurrent: bulkJobs.progressCurrent,
  position: bulkJobs.position,
  progressTotal: bulkJobs.progressTotal,
  summary: bulkJobs.summary,
  issueCount: sql<number>`jsonb_array_length(${bulkJobs.issues})`.mapWith(Number),
  failureReason: bulkJobs.failureReason,
  cancelRequestedAt: bulkJobs.cancelRequestedAt,
  createdBy: bulkJobs.createdBy,
  createdAt: bulkJobs.createdAt,
  updatedAt: bulkJobs.updatedAt,
  startedAt: bulkJobs.startedAt,
  finishedAt: bulkJobs.finishedAt,
};

type Row = Omit<typeof bulkJobs.$inferSelect, 'issues' | 'storeId'> & { issueCount: number };

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0;
}

function summaryOf(value: unknown): BulkSummary {
  // Verified boundary: each field is checked by `count`.
  const object = (typeof value === 'object' && value !== null ? value : {}) as Partial<
    Record<keyof BulkSummary, unknown>
  >;
  return {
    created: count(object.created),
    updated: count(object.updated),
    unchanged: count(object.unchanged),
    failed: count(object.failed),
  };
}

function recordOf(row: Row): BulkJobRecord {
  // Verified boundary: the columns' checks and the writers below give these types.
  return {
    id: row.id as Uuid,
    kind: row.kind,
    status: row.status,
    dryRun: row.dryRun,
    params: row.params as BulkParams,
    inputKey: row.inputKey,
    resultKey: row.resultKey,
    errorReportKey: row.errorReportKey,
    progressCurrent: row.progressCurrent,
    position: row.position,
    progressTotal: row.progressTotal,
    summary: summaryOf(row.summary),
    issueCount: row.issueCount,
    failureReason: row.failureReason as BulkFailure | null,
    cancelRequestedAt: row.cancelRequestedAt,
    createdBy: row.createdBy as Uuid | null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

class PostgresBulkJobRepository extends TenantRepository implements BulkJobRepository {
  #of(...conditions: Parameters<typeof and>) {
    return and(this.ofStore(bulkJobs.storeId), ...conditions);
  }

  async insert(job: NewBulkJob): Promise<BulkJobRecord> {
    const [row] = await this.tx
      .insert(bulkJobs)
      .values({
        id: job.id,
        storeId: this.storeId,
        kind: job.kind,
        status: job.status,
        dryRun: job.dryRun,
        params: job.params,
        inputKey: job.inputKey,
        createdBy: job.createdBy,
        createdAt: job.createdAt,
        updatedAt: job.createdAt,
      })
      .returning(COLUMNS);
    if (row === undefined) throw new Error('The bulk job was not inserted');
    return recordOf(row);
  }

  async find(id: Uuid): Promise<BulkJobRecord | null> {
    const [row] = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.id, id)));
    return row === undefined ? null : recordOf(row);
  }

  async lock(id: Uuid): Promise<BulkJobRecord | null> {
    const [row] = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.id, id)))
      .for('update');
    return row === undefined ? null : recordOf(row);
  }

  async list(query: {
    readonly kinds: readonly BulkJobKind[];
    readonly after: { readonly createdAt: Date; readonly id: Uuid } | null;
    readonly limit: number;
  }): Promise<readonly BulkJobRecord[]> {
    const { after } = query;
    const rows = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(
        this.#of(
          inArray(bulkJobs.kind, [...query.kinds]),
          after === null
            ? undefined
            : or(
                lt(bulkJobs.createdAt, after.createdAt),
                and(eq(bulkJobs.createdAt, after.createdAt), lt(bulkJobs.id, after.id)),
              ),
        ),
      )
      .orderBy(desc(bulkJobs.createdAt), desc(bulkJobs.id))
      .limit(query.limit);
    return rows.map((row) => recordOf(row));
  }

  async update(id: Uuid, changes: BulkJobChanges, now: Date): Promise<BulkJobRecord> {
    const [row] = await this.tx
      .update(bulkJobs)
      .set({ ...changes, updatedAt: now })
      .where(this.#of(eq(bulkJobs.id, id)))
      .returning(COLUMNS);
    if (row === undefined) throw new Error(`Bulk job ${id} is gone`);
    return recordOf(row);
  }

  async advance(id: Uuid, progress: BulkProgress, now: Date): Promise<BulkJobRecord> {
    let kept: readonly RowIssue[] = [];
    if (progress.issues.length > 0) {
      const [current] = await this.tx
        .select({ count: sql<number>`jsonb_array_length(${bulkJobs.issues})`.mapWith(Number) })
        .from(bulkJobs)
        .where(this.#of(eq(bulkJobs.id, id)));
      kept = progress.issues.slice(0, Math.max(ISSUES_KEPT - (current?.count ?? 0), 0));
    }
    const add = (key: keyof BulkSummary) =>
      sql`coalesce((${bulkJobs.summary} ->> ${key})::integer, 0) + ${progress.summary[key]}`;
    const [row] = await this.tx
      .update(bulkJobs)
      .set({
        progressCurrent: progress.current,
        ...(progress.position === undefined ? {} : { position: progress.position }),
        ...(progress.total === undefined ? {} : { progressTotal: progress.total }),
        summary: sql`jsonb_build_object(
          'created', ${add('created')},
          'updated', ${add('updated')},
          'unchanged', ${add('unchanged')},
          'failed', ${add('failed')})`,
        ...(kept.length === 0
          ? {}
          : { issues: sql`${bulkJobs.issues} || ${JSON.stringify(kept)}::jsonb` }),
        updatedAt: now,
      })
      .where(this.#of(eq(bulkJobs.id, id)))
      .returning(COLUMNS);
    if (row === undefined) throw new Error(`Bulk job ${id} is gone`);
    return recordOf(row);
  }

  async issues(id: Uuid): Promise<readonly RowIssue[]> {
    const [row] = await this.tx
      .select({ issues: bulkJobs.issues })
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.id, id)));
    // Verified boundary: only `advance` writes the array, with `RowIssue` items.
    return (row?.issues ?? []) as RowIssue[];
  }

  async lockClaims(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`bulk-claims:${this.storeId}`}, 0))`,
    );
  }

  async runningCount(): Promise<number> {
    const [row] = await this.tx
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.status, 'running')));
    return row?.count ?? 0;
  }

  async createdBefore(before: Date, limit: number): Promise<readonly BulkJobRecord[]> {
    const rows = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(this.#of(lt(bulkJobs.createdAt, before)))
      .orderBy(asc(bulkJobs.createdAt), asc(bulkJobs.id))
      .limit(limit);
    return rows.map((row) => recordOf(row));
  }

  async queuedSince(before: Date): Promise<readonly BulkJobRecord[]> {
    const rows = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.status, 'queued'), lt(bulkJobs.updatedAt, before)));
    return rows.map((row) => recordOf(row));
  }

  async stalledSince(before: Date): Promise<readonly BulkJobRecord[]> {
    const rows = await this.tx
      .select(COLUMNS)
      .from(bulkJobs)
      .where(this.#of(eq(bulkJobs.status, 'running'), lt(bulkJobs.updatedAt, before)));
    return rows.map((row) => recordOf(row));
  }

  async removeAll(ids: readonly Uuid[]): Promise<void> {
    if (ids.length === 0) return;
    await this.tx.delete(bulkJobs).where(this.#of(inArray(bulkJobs.id, [...ids])));
  }
}

export function bulkJobRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => BulkJobRepository {
  return () => new PostgresBulkJobRepository(units.scope);
}
