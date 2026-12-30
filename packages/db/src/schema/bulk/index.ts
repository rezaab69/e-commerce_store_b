// Tables of the bulk module (system architecture §6.1; P2-WP7): the store's imports and exports.
// A job's files live in object storage under `stores/{store_id}/bulk/{job_id}/`; the row describes
// the job and holds its progress, so that a job that stopped resumes where it was. Rows and files
// are deleted 7 days after the job was created (security §9). Timestamps have no database default:
// the writer sets them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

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

/**
 * An import waits for its file (`awaiting_file`), then every job is `queued`, `running`, and ends
 * `succeeded`, `failed` or `cancelled`.
 */
export const BULK_JOB_STATUSES = [
  'awaiting_file',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const;

export const bulkJobs = tenantTable(
  'bulk_jobs',
  {
    kind: text({ enum: BULK_JOB_KINDS }).notNull(),
    status: text({ enum: BULK_JOB_STATUSES }).notNull(),
    /** An import that checks every row and changes nothing. */
    dryRun: boolean().notNull().default(false),
    /** What the job was asked: the export's filters, the import's file name and size. */
    params: jsonb().notNull().default({}),
    /** The uploaded file of an import. */
    inputKey: text(),
    /** The file an export wrote. */
    resultKey: text(),
    /** The rows an import could not take, with why. */
    errorReportKey: text(),
    /** Rows read (imports) or products written (exports); an import resumes after them. */
    progressCurrent: integer().notNull().default(0),
    progressTotal: integer(),
    /** The last product an edit wrote, as `<created at>|<id>`: it resumes after that one. */
    position: text(),
    /** Counts by outcome: created, updated, unchanged, failed. */
    summary: jsonb().notNull().default({}),
    /** The row issues found so far, at most 10,000, for the error report. */
    issues: jsonb().notNull().default([]),
    /** Why a job failed as a whole: the file was missing or not CSV, its header was wrong… */
    failureReason: text(),
    cancelRequestedAt: timestamp({ withTimezone: true }),
    /** The user who started it; users live in the control plane, so no foreign key. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // The job list, newest first; the retention job reads the oldest.
    index('bulk_jobs_store_id_created_at_id_idx').on(table.storeId, table.createdAt, table.id),
    // The store's running jobs, against its concurrency cap.
    index('bulk_jobs_store_id_status_idx').on(table.storeId, table.status),
    check(
      'bulk_jobs_kind_check',
      sql`kind in ('product_import', 'product_export', 'inventory_import', 'inventory_export', 'customer_import', 'customer_export', 'order_export', 'audit_export', 'store_export', 'product_edit')`,
    ),
    check(
      'bulk_jobs_status_check',
      sql`status in ('awaiting_file', 'queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      'bulk_jobs_progress_check',
      sql`progress_current >= 0 and (progress_total is null or progress_total >= 0)`,
    ),
    check(
      'bulk_jobs_dry_run_check',
      sql`not dry_run or kind in ('product_import', 'inventory_import', 'customer_import')`,
    ),
  ],
);
