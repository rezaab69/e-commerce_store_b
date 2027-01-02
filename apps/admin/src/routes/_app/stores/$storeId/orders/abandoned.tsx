import { ABANDONED_CHECKOUT_STATUSES } from '@sb/contracts';
import {
  Badge,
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
import { ShoppingCartIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../../../../api.ts';
import { messageKeyOf } from '../../../../../errors.ts';
import { ChoiceFilter } from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { moneyText } from '../../../../../orders/order-text.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** Checkouts that were left, and which of them came back (CHK-010, P6.3.3). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/abandoned')({
  validateSearch: z.object({
    status: z.enum(ABANDONED_CHECKOUT_STATUSES).optional().catch(undefined),
    ...cursorSearchFields,
  }),
  component: AbandonedPage,
});

type Checkout = Answer<'listAbandonedCheckouts'>['data'][number];

const PAGE_SIZE = 25;

const STATUS_TONES = {
  open: 'warning',
  recovered: 'success',
  completed: 'neutral',
} as const satisfies Record<Checkout['status'], string>;

function AbandonedPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="orders:read">
      <Abandoned />
    </RequirePermission>
  );
}

function Abandoned(): JSX.Element {
  const t = useTranslations('admin.abandonedCheckouts');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = {
    limit: PAGE_SIZE,
    ...(search.status === undefined ? {} : { status: search.status }),
    ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
  };
  const checkouts = useQuery({
    queryKey: ['stores', store.id, 'abandoned-checkouts', query] as const,
    queryFn: ({ signal }) =>
      api.listAbandonedCheckouts({ params: { storeId: store.id }, query }, { signal }),
    placeholderData: keepPreviousData,
  });
  return (
    <Page>
      <PageHeader
        title={t('title')}
        description={t.rich('description', {
          settings: (chunks) => (
            <Link
              to="/stores/$storeId/settings/checkout"
              params={{ storeId: store.id }}
              className="text-link-inline"
            >
              {chunks}
            </Link>
          ),
        })}
      />
      <search className="flex flex-wrap items-center gap-2">
        <ChoiceFilter
          label={t('status')}
          value={search.status}
          anyLabel={t('anyStatus')}
          options={ABANDONED_CHECKOUT_STATUSES.map((value) => ({
            value,
            label: t(`statuses.${value}`),
          }))}
          onChange={(status) => {
            void navigate({ search: (current) => firstPage({ ...current, status }) });
          }}
        />
      </search>
      {checkouts.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : checkouts.isError ? (
        <ListFailed error={checkouts.error} retry={() => void checkouts.refetch()} />
      ) : checkouts.data.data.length === 0 ? (
        <EmptyState
          icon={<ShoppingCartIcon aria-hidden />}
          title={t(search.status === undefined ? 'emptyTitle' : 'noMatchTitle')}
          description={t(search.status === undefined ? 'emptyDescription' : 'noMatchDescription')}
        />
      ) : (
        <>
          <CheckoutTable checkouts={checkouts.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={checkouts.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = checkouts.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<Checkout>();

function CheckoutTable({ checkouts }: { readonly checkouts: readonly Checkout[] }): JSX.Element {
  const t = useTranslations('admin.abandonedCheckouts');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const definitions = useMemo(
    () => [
      columns.accessor('email', {
        header: t('columns.customer'),
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            {row.original.customerName === '' ? null : <bdi>{row.original.customerName}</bdi>}
            <bdi className={row.original.customerName === '' ? '' : 'text-sm text-fg-muted'}>
              {getValue()}
            </bdi>
          </span>
        ),
      }),
      columns.accessor('abandonedAt', {
        header: t('columns.abandonedAt'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.dateTime(new Date(getValue()))}</span>
        ),
      }),
      columns.accessor('lines', {
        header: t('columns.items'),
        cell: ({ getValue }) => (
          <ul>
            {getValue()
              .map(({ title, variantTitle, quantity }) =>
                t('item', {
                  title: variantTitle === '' ? title : `${title} · ${variantTitle}`,
                  quantity,
                }),
              )
              // A product is on several lines when its properties differ.
              .map((text, index, all) => (
                <li key={`${text} ${String(all.indexOf(text, index))}`}>{text}</li>
              ))}
          </ul>
        ),
      }),
      columns.accessor(({ value }) => moneyText(formatters, value), {
        id: 'value',
        header: t('columns.value'),
      }),
      columns.accessor('recoveryEmail', {
        header: t('columns.email'),
        cell: ({ row, getValue }) =>
          t(row.original.openedAt === null ? `emails.${messageKeyOf(getValue())}` : 'opened'),
      }),
      columns.accessor('status', {
        header: t('columns.status'),
        cell: ({ row: { original }, getValue }) => (
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONES[getValue()]}>{t(`statuses.${getValue()}`)}</Badge>
            {original.order === null ? null : (
              <Link
                to="/stores/$storeId/orders/$orderId"
                params={{ storeId: store.id, orderId: original.order.id }}
                className="hover:underline"
              >
                <bdi>{original.order.name}</bdi>
              </Link>
            )}
          </span>
        ),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={checkouts}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['value', 'status'] }}
      endColumns={['value']}
      caption={t('title')}
    />
  );
}
