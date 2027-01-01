import { ANALYTICS_REPORTS } from '@sb/contracts';
import { isCurrencyCode, money } from '@sb/core';
import { countryOptions } from '@sb/i18n';
import {
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Skeleton,
} from '@sb/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, notFound, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, DownloadIcon, ChartNoAxesColumnIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { z } from 'zod';

import {
  csvOf,
  type Report,
  type ReportCell,
  type ReportColumn,
} from '../../../../../../analytics/report-text.ts';
import { ReportsNotIncluded } from '../../../../../../analytics/reports-not-included.tsx';
import { sourceText } from '../../../../../../analytics/source-text.ts';
import { saveText } from '../../../../../../bulk/transfer.ts';
import {
  type DateRange,
  dateRangeSearchFields,
  rangeOfSearch,
} from '../../../../../../lists/date-range-search.ts';
import { messageKeyOf } from '../../../../../../errors.ts';
import { DateRangeFilter } from '../../../../../../lists/date-range.tsx';
import { ListFailed } from '../../../../../../lists/list-failed.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import {
  useStoreFormatters,
  useStoreToday,
} from '../../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../../route.tsx';

const ReportName = z.enum(ANALYTICS_REPORTS);

/** One report of a period, as a table and as a CSV file (ANL-002, P6.4.4). */
export const Route = createFileRoute('/_app/stores/$storeId/analytics/reports/$report')({
  validateSearch: z.object(dateRangeSearchFields),
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's way to say so
    if (!ReportName.safeParse(params.report).success) throw notFound();
  },
  component: ReportPage,
});

function ReportPage(): JSX.Element {
  const t = useTranslations('admin.analytics.reports');
  const store = useCurrentStore();
  const today = useStoreToday();
  const report = ReportName.parse(Route.useParams().report);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RequirePermission store={store} permission="analytics:read">
      <Page>
        <PageHeader
          title={t(`names.${messageKeyOf(report)}`)}
          description={t(`descriptions.${messageKeyOf(report)}`)}
          back={
            <Link
              to="/stores/$storeId/analytics/reports"
              params={{ storeId: store.id }}
              className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
            >
              <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
              {t('back')}
            </Link>
          }
        />
        {store.entitlements['analytics.reports'] ? (
          today === null ? null : (
            <>
              <search className="flex flex-wrap items-center gap-2">
                <DateRangeFilter
                  search={search}
                  today={today}
                  onChange={(next) => {
                    void navigate({ search: next });
                  }}
                />
              </search>
              <ReportTable report={report} range={rangeOfSearch(search, today)} />
            </>
          )
        ) : (
          <ReportsNotIncluded store={store} />
        )}
      </Page>
    </RequirePermission>
  );
}

interface Row {
  readonly id: string;
  readonly cells: Report['rows'][number];
}

const tableColumns = dataTableColumns<Row>();

function ReportTable({
  report,
  range,
}: {
  readonly report: z.output<typeof ReportName>;
  readonly range: DateRange;
}): JSX.Element {
  const t = useTranslations('admin.analytics.reports');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const formatters = useStoreFormatters();
  const locale = useLocale();
  const answer = useQuery({
    queryKey: ['stores', store.id, 'analytics', 'reports', report, range] as const,
    queryFn: ({ signal }) =>
      api.getAnalyticsReport({ params: { storeId: store.id, report }, query: range }, { signal }),
    placeholderData: keepPreviousData,
  });
  const { columns, currency, rows } = answer.data ?? { columns: [], currency: '', rows: [] };
  const definitions = useMemo(() => {
    const days = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', dateStyle: 'medium' });
    const countries = new Map(countryOptions(locale).map(({ value, label }) => [value, label]));
    const text = ({ name, type }: ReportColumn, cell: ReportCell): string => {
      if (cell === null) return t(`nothing.${name === 'collection' ? 'collection' : 'other'}`);
      if (typeof cell === 'number') {
        return type === 'money' && isCurrencyCode(currency)
          ? formatters.money(money(cell, currency))
          : formatters.number(cell);
      }
      if (type === 'day') return days.format(new Date(cell));
      if (type === 'country') return countries.get(cell) ?? cell;
      if (name === 'source') return sourceText(cell, t('direct'));
      const word = `words.${messageKeyOf(cell)}` as 'words.returning';
      return type === 'code' && t.has(word) ? t(word) : cell;
    };
    return columns.map((column, index) =>
      tableColumns.display({
        id: column.name,
        header: t(`columns.${column.name}`),
        cell: ({ row }) => (
          <span className={typeof row.original.cells[index] === 'number' ? 'tabular-nums' : ''}>
            {text(column, row.original.cells[index] ?? null)}
          </span>
        ),
      }),
    );
  }, [columns, currency, formatters, locale, t]);
  if (answer.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </LoadingState>
    );
  }
  if (answer.isError) {
    return <ListFailed error={answer.error} retry={() => void answer.refetch()} />;
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<ChartNoAxesColumnIcon aria-hidden />}
        title={t('emptyTitle')}
        description={t('emptyDescription')}
      />
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="secondary"
        disabled={answer.isPlaceholderData}
        onClick={() => {
          const { data } = answer;
          saveText(
            `${data.report}-${data.from}-${data.to}.csv`,
            csvOf(data, ({ name }) => t(`columns.${name}`)),
          );
        }}
      >
        <DownloadIcon aria-hidden className="size-4" />
        {t('download')}
      </Button>
      {answer.data.isTruncated ? (
        <p className="text-sm text-fg-muted">{t('truncated', { count: rows.length })}</p>
      ) : null}
      <DataTable
        data={rows.map((cells, index): Row => ({ id: String(index), cells }))}
        columns={definitions}
        getRowId={({ id }) => id}
        caption={t(`names.${messageKeyOf(report)}`)}
        className={answer.isPlaceholderData ? 'opacity-60' : ''}
      />
    </div>
  );
}
