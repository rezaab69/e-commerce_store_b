import {
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Skeleton,
} from '@sb/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, ChartNoAxesColumnIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../../../../api.ts';
import {
  type DateRange,
  dateRangeSearchFields,
  rangeOfSearch,
} from '../../../../../lists/date-range-search.ts';
import { DateRangeFilter } from '../../../../../lists/date-range.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { moneyText } from '../../../../../orders/order-text.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters, useStoreToday } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** How discounts were used, and what the orders that have them brought in (DSC-006, P6.2.4). */
export const Route = createFileRoute('/_app/stores/$storeId/discounts/report')({
  validateSearch: z.object(dateRangeSearchFields),
  component: DiscountReportPage,
});

function DiscountReportPage(): JSX.Element {
  const t = useTranslations('admin.discounts.report');
  const store = useCurrentStore();
  const today = useStoreToday();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RequirePermission store={store} permission="discounts:read">
      <Page>
        <PageHeader
          title={t('title')}
          description={t('description')}
          back={
            <Link
              to="/stores/$storeId/discounts"
              params={{ storeId: store.id }}
              className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
            >
              <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
              {t('back')}
            </Link>
          }
        />
        {today === null ? null : (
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
            <Report range={rangeOfSearch(search, today)} />
          </>
        )}
      </Page>
    </RequirePermission>
  );
}

type Usage = Answer<'getDiscountReport'>['data'][number];

const columns = dataTableColumns<Usage>();

function Report({ range }: { readonly range: DateRange }): JSX.Element {
  const t = useTranslations('admin.discounts.report');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const formatters = useStoreFormatters();
  const report = useQuery({
    queryKey: ['stores', store.id, 'discounts', 'report', range] as const,
    queryFn: ({ signal }) =>
      api.getDiscountReport({ params: { storeId: store.id }, query: range }, { signal }),
    placeholderData: keepPreviousData,
  });
  const definitions = useMemo(
    () => [
      columns.accessor(({ code, title }) => (code === '' ? title : code), {
        id: 'discount',
        header: t('columns.discount'),
        cell: ({ row, getValue }) => {
          const { discountId, code, title } = row.original;
          const name =
            discountId === null ? (
              getValue()
            ) : (
              <Link
                to="/stores/$storeId/discounts/$discountId"
                params={{ storeId: store.id, discountId }}
                className="font-medium hover:underline"
              >
                {getValue()}
              </Link>
            );
          return (
            <span className="flex flex-col">
              {name}
              <span className="text-xs text-fg-muted">
                {code === '' ? t('automatic') : title === code ? null : title}
              </span>
            </span>
          );
        },
      }),
      columns.accessor('ordersCount', {
        header: t('columns.orders'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('discountTotal', {
        header: t('columns.discounted'),
        cell: ({ getValue }) => moneyText(formatters, getValue()),
      }),
      columns.accessor('revenue', {
        header: t('columns.revenue'),
        cell: ({ getValue }) => moneyText(formatters, getValue()),
      }),
    ],
    [t, store.id, formatters],
  );
  if (report.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </LoadingState>
    );
  }
  if (report.isError) {
    return <ListFailed error={report.error} retry={() => void report.refetch()} />;
  }
  if (report.data.data.length === 0) {
    return (
      <EmptyState
        icon={<ChartNoAxesColumnIcon aria-hidden />}
        title={t('emptyTitle')}
        description={t('emptyDescription')}
      />
    );
  }
  return (
    <DataTable
      data={report.data.data}
      columns={definitions}
      getRowId={({ discountId, code, title }) => discountId ?? `${code} ${title}`}
      caption={t('title')}
    />
  );
}
