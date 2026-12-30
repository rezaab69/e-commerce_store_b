// What the admin says about a bulk job (P2.7.5): its kind, status, progress, outcome and why it
// failed, the same in the job list and the import wizard.
import { BULK_IMPORT_MAX_BYTES, BULK_IMPORT_MAX_ROWS } from '@sb/contracts';
import type { BadgeTone } from '@sb/ui';
import { useCallback, useMemo } from 'react';
import { useTranslations } from 'use-intl';

import type { BulkJob } from '../api.ts';
import { messageKeyOf } from '../errors.ts';

export const IMPORT_LIMITS = {
  megabytes: BULK_IMPORT_MAX_BYTES / (1024 * 1024),
  rows: BULK_IMPORT_MAX_ROWS,
} as const;

export const STATUS_TONES: Readonly<Record<BulkJob['status'], BadgeTone>> = {
  awaiting_file: 'neutral',
  queued: 'neutral',
  running: 'accent',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'warning',
};

const EXPORT_SUMMARIES = {
  product_export: 'productExportSummary',
  customer_export: 'customerExportSummary',
  order_export: 'orderExportSummary',
  audit_export: 'auditExportSummary',
  store_export: 'storeExportSummary',
} as const as Readonly<
  Partial<
    Record<
      BulkJob['kind'],
      | 'productExportSummary'
      | 'customerExportSummary'
      | 'orderExportSummary'
      | 'auditExportSummary'
      | 'storeExportSummary'
    >
  >
>;

function isImport(job: Pick<BulkJob, 'kind'>): boolean {
  return job.kind.endsWith('_import');
}

export interface JobText {
  readonly kind: (job: Pick<BulkJob, 'kind'>) => string;
  readonly status: (job: Pick<BulkJob, 'status' | 'cancelRequested'>) => string;
  readonly progress: (job: Pick<BulkJob, 'kind' | 'progress'>) => string;
  readonly summary: (job: Pick<BulkJob, 'kind' | 'dryRun' | 'summary'>) => string;
  readonly failure: (reason: NonNullable<BulkJob['failureReason']>) => string;
}

export function useJobText(): JobText {
  const t = useTranslations('admin.bulk');
  const kind = useCallback(
    (job: Pick<BulkJob, 'kind'>) => t(`kinds.${messageKeyOf(job.kind)}`),
    [t],
  );
  const status = useCallback(
    (job: Pick<BulkJob, 'status' | 'cancelRequested'>) =>
      job.cancelRequested && job.status === 'running'
        ? t('cancelling')
        : t(`statuses.${messageKeyOf(job.status)}`),
    [t],
  );
  // A product export counts the products it wrote, which span several rows each; every other
  // job counts rows (`BulkJobSummary`).
  const progress = useCallback(
    ({ kind: jobKind, progress: { current, total } }: Pick<BulkJob, 'kind' | 'progress'>) => {
      if (jobKind === 'product_export' || jobKind === 'product_edit') {
        return total === null
          ? t('productProgressUnknown', { current })
          : t('productProgress', { current, total });
      }
      return total === null ? t('progressUnknown', { current }) : t('progress', { current, total });
    },
    [t],
  );
  const summary = useCallback(
    (job: Pick<BulkJob, 'kind' | 'dryRun' | 'summary'>) =>
      job.kind === 'product_edit'
        ? t('productEditSummary', { ...job.summary })
        : isImport(job)
          ? t(job.dryRun ? 'dryRunSummary' : 'importSummary', { ...job.summary })
          : t(EXPORT_SUMMARIES[job.kind] ?? 'inventoryExportSummary', {
              created: job.summary.created,
            }),
    [t],
  );
  const failure = useCallback(
    (reason: NonNullable<BulkJob['failureReason']>) =>
      t(`failures.${messageKeyOf(reason)}`, IMPORT_LIMITS),
    [t],
  );
  return useMemo(
    () => ({ kind, status, progress, summary, failure }),
    [kind, status, progress, summary, failure],
  );
}
