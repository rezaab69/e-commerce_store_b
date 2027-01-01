import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  DropdownMenuItem,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { FileSpreadsheetIcon } from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type BulkJob, bulkJobsQuery, isBulkJobActive } from '../../../../api.ts';
import { ExportDialog } from '../../../../bulk/export-dialog.tsx';
import { StoreExportDialog } from '../../../../bulk/store-export-dialog.tsx';
import { ImportWizard } from '../../../../bulk/import-wizard.tsx';
import { isMigration, MigrationChecklist } from '../../../../bulk/migration-checklist.tsx';
import { STATUS_TONES, useJobText } from '../../../../bulk/job-text.ts';
import { mayRun } from '../../../../bulk/transfer.ts';
import { useDescribeFailure } from '../../../../errors.ts';
import { ListFailed } from '../../../../lists/list-failed.tsx';
import { cursorSearchFields, nextPage, previousPage } from '../../../../lists/pages.ts';
import { can } from '../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from './route.tsx';
import { MoreActions } from '../../../../lists/more-actions.tsx';

/** The job list's page, in the URL (UX §5 "List page"). */
const jobSearch = z.object({ ...cursorSearchFields });

/** The store's imports and exports of the last 7 days (CAT-008, INV-006; P2.7.5). */
export const Route = createFileRoute('/_app/stores/$storeId/bulk-jobs')({
  validateSearch: jobSearch,
  component: BulkJobsPage,
});

const PAGE_SIZE = 25;

function BulkJobsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:read">
      <BulkJobs />
    </RequirePermission>
  );
}

function BulkJobs(): JSX.Element {
  const t = useTranslations('admin.bulk');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const jobs = useQuery(
    bulkJobsQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);

  return (
    <Page>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <MoreActions>
              <DropdownMenuItem
                onSelect={() => {
                  setExporting(true);
                }}
              >
                {t('exportProducts')}
              </DropdownMenuItem>
              {mayRun(store, 'store_export') ? (
                <DropdownMenuItem
                  onSelect={() => {
                    setExportingAll(true);
                  }}
                >
                  {t('exportStore')}
                </DropdownMenuItem>
              ) : null}
            </MoreActions>
            {can(store, 'products:write') ? (
              <Button
                onClick={() => {
                  setImporting(true);
                }}
              >
                {t('importProducts')}
              </Button>
            ) : null}
          </>
        }
      />
      <StoreExportDialog store={store} open={exportingAll} onOpenChange={setExportingAll} />
      <ImportWizard
        store={store}
        kind="product_import"
        open={importing}
        onOpenChange={setImporting}
      />
      <ExportDialog
        store={store}
        kind="product_export"
        open={exporting}
        onOpenChange={setExporting}
      />
      {jobs.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : jobs.isError ? (
        <ListFailed error={jobs.error} retry={() => void jobs.refetch()} />
      ) : jobs.data.data.length === 0 && search.cursor === undefined ? (
        <EmptyState
          icon={<FileSpreadsheetIcon aria-hidden />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            <Button asChild variant="secondary">
              <Link to="/stores/$storeId/products" params={{ storeId: store.id }}>
                {t('toProducts')}
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <JobTable jobs={jobs.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={jobs.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = jobs.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<BulkJob>();

/**
 * The table's columns depend only on the translations: each cell reads what else it needs, so
 * the rows are not rebuilt, and their buttons not replaced, when the store's formatters load.
 */
function JobTable({ jobs }: { readonly jobs: readonly BulkJob[] }): JSX.Element {
  const t = useTranslations('admin.bulk');
  const definitions = useMemo(
    () => [
      columns.accessor('kind', {
        header: t('columns.job'),
        cell: ({ row: { original: job } }) => <JobName job={job} />,
      }),
      columns.accessor('status', {
        header: t('columns.status'),
        cell: ({ row: { original: job } }) => <JobStatus job={job} />,
      }),
      columns.accessor('summary', {
        header: t('columns.result'),
        cell: ({ row: { original: job } }) => <JobOutcome job={job} />,
      }),
      columns.accessor('createdAt', {
        header: t('columns.created'),
        cell: ({ getValue }) => <CreatedAt value={getValue()} />,
      }),
      columns.display({
        id: 'files',
        header: t('columns.files'),
        cell: ({ row: { original: job } }) => <JobActions job={job} />,
      }),
    ],
    [t],
  );
  return (
    <DataTable
      data={jobs}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['status', 'files'] }}
      caption={t('title')}
    />
  );
}

function JobName({ job }: { readonly job: BulkJob }): JSX.Element {
  const t = useTranslations('admin.bulk');
  const text = useJobText();
  return (
    <div className="flex flex-col">
      <span className="font-medium">
        {text.kind(job)}
        {job.dryRun ? (
          <Badge className="ms-2" tone="neutral">
            {t('dryRun')}
          </Badge>
        ) : null}
      </span>
      {job.filename === null ? null : (
        <span className="text-sm break-all text-fg-muted">{job.filename}</span>
      )}
    </div>
  );
}

function JobStatus({ job }: { readonly job: BulkJob }): JSX.Element {
  const text = useJobText();
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={STATUS_TONES[job.status]}>{text.status(job)}</Badge>
      {job.status === 'running' ? (
        <span className="text-sm text-fg-muted">{text.progress(job)}</span>
      ) : null}
    </div>
  );
}

function JobOutcome({ job }: { readonly job: BulkJob }): JSX.Element | null {
  const text = useJobText();
  if (job.failureReason !== null) {
    return <span className="text-sm text-danger">{text.failure(job.failureReason)}</span>;
  }
  return job.status === 'succeeded' ? <span className="text-sm">{text.summary(job)}</span> : null;
}

function CreatedAt({ value }: { readonly value: string }): string {
  return useStoreFormatters().dateTime(new Date(value), 'short');
}

function JobActions({ job }: { readonly job: BulkJob }): JSX.Element {
  const t = useTranslations('admin.bulk');
  const store = useCurrentStore();
  const text = useJobText();
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const [cancelling, setCancelling] = useState(false);
  const name = text.kind(job);

  const cancel = async () => {
    setCancelling(true);
    try {
      const cancelled = await api.cancelBulkJob({ params: { storeId: store.id, jobId: job.id } });
      if (cancelled.status === 'running') toast({ title: t('cancelRequested'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'bulk-jobs'] });
    } catch (error) {
      toast({ title: t('cancelFailed'), description: describeFailure(error), tone: 'danger' });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {isMigration(job) ? <MigrationChecklist job={job} storeId={store.id} /> : null}
      {job.result === null ? null : (
        <Button asChild size="sm" variant="secondary">
          <a href={job.result.url} aria-label={t('downloadOf', { job: name })}>
            {t(job.kind === 'product_import' ? 'downloadRedirects' : 'download')}
          </a>
        </Button>
      )}
      {job.errorReport === null ? null : (
        <Button asChild size="sm" variant="secondary">
          <a href={job.errorReport.url} aria-label={t('errorReportOf', { job: name })}>
            {t('errorReport')}
          </a>
        </Button>
      )}
      {isBulkJobActive(job) && !job.cancelRequested && mayRun(store, job.kind) ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={cancelling}
          aria-label={t('cancelOf', { job: name })}
          onClick={() => void cancel()}
        >
          {t('cancel')}
        </Button>
      ) : null}
    </div>
  );
}
