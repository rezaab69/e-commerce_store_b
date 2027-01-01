import { SEARCH_MAX_LENGTH } from '@sb/contracts';
import {
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  RowTitle,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { SearchXIcon, UsersIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Segment, segmentsQuery } from '../../../../../api.ts';
import { SearchBox } from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

const segmentSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  ...cursorSearchFields,
});

/** The customer segments (CUS-004; P6.1.2). */
export const Route = createFileRoute('/_app/stores/$storeId/segments/')({
  validateSearch: segmentSearch,
  component: SegmentsPage,
});

const PAGE_SIZE = 25;

function SegmentsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="customers:read">
      <Segments />
    </RequirePermission>
  );
}

function Segments(): JSX.Element {
  const t = useTranslations('admin.segments');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const segments = useQuery(
    segmentsQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const add = can(store, 'customers:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/segments/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} actions={add ?? null} />
      <search>
        <SearchBox
          label={t('search')}
          value={search.q ?? ''}
          onSearch={(q) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: q === '' ? undefined : q }),
            });
          }}
        />
      </search>
      {segments.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : segments.isError ? (
        <ListFailed error={segments.error} retry={() => void segments.refetch()} />
      ) : segments.data.data.length === 0 ? (
        search.q === undefined ? (
          <EmptyState
            icon={<UsersIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={add}
          />
        ) : (
          <EmptyState
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
          />
        )
      ) : (
        <>
          <SegmentTable segments={segments.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={segments.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = segments.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<Segment>();

function SegmentTable({ segments }: { readonly segments: readonly Segment[] }): JSX.Element {
  const t = useTranslations('admin.segments');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('name', {
        header: t('columns.name'),
        cell: ({ row, getValue }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/segments/$segmentId"
              params={{ storeId: store.id, segmentId: row.original.id }}
              className="font-medium hover:underline"
            >
              {getValue()}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor(({ conditions }) => conditions.length, {
        id: 'conditions',
        header: t('columns.conditions'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('customersCount', {
        header: t('columns.customers'),
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            {formatters.number(getValue())}
            <span className="text-xs text-fg-muted">
              {t('countedAt', { date: formatters.dateTime(new Date(row.original.countedAt)) })}
            </span>
          </span>
        ),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={segments}
      columns={definitions}
      getRowId={({ id }) => id}
      endColumns={['conditions', 'customersCount']}
      caption={t('title')}
      onOpenRow={({ id }) => {
        void navigate({
          to: '/stores/$storeId/segments/$segmentId',
          params: { storeId: store.id, segmentId: id },
        });
      }}
    />
  );
}
