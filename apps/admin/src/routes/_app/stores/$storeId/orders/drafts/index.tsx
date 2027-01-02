import { DRAFT_ORDER_STATUSES, SEARCH_MAX_LENGTH } from '@sb/contracts';
import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  Skeleton,
} from '@sb/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { FilePenLineIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../../../../../api.ts';
import { ChoiceFilter, SearchBox } from '../../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../../lists/pages.ts';
import { DRAFT_TONES } from '../../../../../../orders/drafts/draft-text.ts';
import { moneyText } from '../../../../../../orders/order-text.ts';
import { can } from '../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../../route.tsx';

/** Draft orders (ORD-008; P6.7.3). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/drafts/')({
  validateSearch: z.object({
    q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
    status: z.enum(DRAFT_ORDER_STATUSES).optional().catch(undefined),
    ...cursorSearchFields,
  }),
  component: DraftsPage,
});

type Draft = Answer<'listDraftOrders'>['data'][number];

const PAGE_SIZE = 25;

function DraftsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="orders:read">
      <Drafts />
    </RequirePermission>
  );
}

function Drafts(): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = {
    limit: PAGE_SIZE,
    ...(search.q === undefined ? {} : { q: search.q }),
    ...(search.status === undefined ? {} : { status: search.status }),
    ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
  };
  const drafts = useQuery({
    queryKey: ['stores', store.id, 'draft-orders', 'list', query] as const,
    queryFn: ({ signal }) =>
      api.listDraftOrders({ params: { storeId: store.id }, query }, { signal }),
    placeholderData: keepPreviousData,
  });
  const isNarrowed = search.q !== undefined || search.status !== undefined;
  const create = can(store, 'orders:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/orders/drafts/new" params={{ storeId: store.id }}>
        {t('create')}
      </Link>
    </Button>
  ) : undefined;
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} actions={create} />
      <search className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t('search')}
          value={search.q ?? ''}
          onSearch={(q) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: q === '' ? undefined : q }),
            });
          }}
        />
        <ChoiceFilter
          label={t('status')}
          value={search.status}
          anyLabel={t('anyStatus')}
          options={DRAFT_ORDER_STATUSES.map((value) => ({ value, label: t(`statuses.${value}`) }))}
          onChange={(status) => {
            void navigate({ search: (current) => firstPage({ ...current, status }) });
          }}
        />
      </search>
      {drafts.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : drafts.isError ? (
        <ListFailed error={drafts.error} retry={() => void drafts.refetch()} />
      ) : drafts.data.data.length === 0 ? (
        <EmptyState
          icon={<FilePenLineIcon aria-hidden />}
          title={t(isNarrowed ? 'noMatchTitle' : 'emptyTitle')}
          description={t(isNarrowed ? 'noMatchDescription' : 'emptyDescription')}
        />
      ) : (
        <>
          <DraftTable drafts={drafts.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={drafts.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = drafts.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<Draft>();

function DraftTable({ drafts }: { readonly drafts: readonly Draft[] }): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('name', {
        header: t('columns.draft'),
        cell: ({ row, getValue }) => (
          <Link
            to="/stores/$storeId/orders/drafts/$draftOrderId"
            params={{ storeId: store.id, draftOrderId: row.original.id }}
            className="font-medium hover:underline"
          >
            <bdi>{getValue()}</bdi>
          </Link>
        ),
      }),
      columns.accessor('createdAt', {
        header: t('columns.createdAt'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.dateTime(new Date(getValue()))}</span>
        ),
      }),
      columns.accessor(({ customerName, email }) => (customerName === '' ? email : customerName), {
        id: 'customer',
        header: t('columns.customer'),
      }),
      columns.accessor('status', {
        header: t('status'),
        cell: ({ row, getValue }) => (
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={DRAFT_TONES[getValue()]}>{t(`statuses.${getValue()}`)}</Badge>
            {row.original.order === null ? null : (
              <Link
                to="/stores/$storeId/orders/$orderId"
                params={{ storeId: store.id, orderId: row.original.order.id }}
                className="text-link-inline"
              >
                <bdi>{row.original.order.name}</bdi>
              </Link>
            )}
          </span>
        ),
      }),
      columns.accessor(({ total }) => moneyText(formatters, total), {
        id: 'total',
        header: t('columns.total'),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={drafts}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['customer', 'total', 'status'] }}
      endColumns={['total']}
      caption={t('title')}
      onOpenRow={({ id }) => {
        void navigate({
          to: '/stores/$storeId/orders/drafts/$draftOrderId',
          params: { storeId: store.id, draftOrderId: id },
        });
      }}
    />
  );
}
