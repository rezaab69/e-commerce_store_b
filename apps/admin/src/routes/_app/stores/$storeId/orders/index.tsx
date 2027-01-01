import {
  ORDER_FINANCIAL_STATUS_VALUES,
  ORDER_FULFILLMENT_STATUS_VALUES,
  ORDER_STATUS_VALUES,
  ORDER_TAG_MAX_LENGTH,
  SEARCH_MAX_LENGTH,
} from '@sb/contracts';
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
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ReceiptTextIcon, SearchXIcon, SlidersHorizontalIcon } from 'lucide-react';
import { type JSX, useId, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { customerQuery, ordersQuery, type OrderSummary } from '../../../../../api.ts';
import { ExportDialog } from '../../../../../bulk/export-dialog.tsx';
import { customerName } from '../../../../../customers/customer-form.ts';
import { messageKeyOf, sortKeyOf } from '../../../../../errors.ts';
import {
  type ActiveFilter,
  ChoiceFilter,
  FilterChips,
  FilterField,
  IN_FIELD,
  SearchBox,
} from '../../../../../lists/filters.tsx';
import { SavedViews } from '../../../../../lists/saved-views.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import {
  dayEnd,
  dayStart,
  FINANCIAL_TONES,
  FULFILLMENT_TONES,
  moneyText,
  STATUS_TONES,
} from '../../../../../orders/order-text.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { useStoreDetails, useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';
import { DateInput } from '../../../../../components/date-input.tsx';

const SORTS = ['-placedAt', 'placedAt'] as const;

const orderSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  /** Nothing here means the open ones: archiving takes an order out of sight (commerce flows §7). */
  status: z
    .enum([...ORDER_STATUS_VALUES, 'all'])
    .optional()
    .catch(undefined),
  payment: z.enum(ORDER_FINANCIAL_STATUS_VALUES).optional().catch(undefined),
  fulfillment: z.enum(ORDER_FULFILLMENT_STATUS_VALUES).optional().catch(undefined),
  tag: z.string().trim().min(1).max(ORDER_TAG_MAX_LENGTH).optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  customer: z.string().min(1).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

type OrderSearch = z.output<typeof orderSearch>;

/** The order list (ORD-001, P4.8.5). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/')({
  validateSearch: orderSearch,
  component: OrdersPage,
});

const PAGE_SIZE = 25;

function OrdersPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="orders:read">
      <Orders />
    </RequirePermission>
  );
}

function Orders(): JSX.Element {
  const t = useTranslations('admin.orders');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const formatters = useStoreFormatters();
  const timeZone = useStoreDetails().data?.timezone;
  const from = timeZone && search.from ? dayStart(search.from, timeZone) : undefined;
  const to = timeZone && search.to ? dayEnd(search.to, timeZone) : undefined;
  const dated = search.from !== undefined || search.to !== undefined;
  const status = search.status ?? 'open';
  const [exporting, setExporting] = useState(false);
  // The filters needed now and then; in sight from the start when one of them is at work.
  const [showsMore, setShowsMore] = useState(dated || search.tag !== undefined);
  // What both the list and its export narrow the orders to.
  const narrowed = {
    ...(search.q === undefined ? {} : { q: search.q }),
    ...(status === 'all' ? {} : { status }),
    ...(search.payment === undefined ? {} : { financialStatus: search.payment }),
    ...(search.fulfillment === undefined ? {} : { fulfillmentStatus: search.fulfillment }),
    ...(search.tag === undefined ? {} : { tag: search.tag }),
    ...(search.customer === undefined ? {} : { customerId: search.customer }),
  };
  const orders = useQuery({
    ...ordersQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: search.sort,
      ...narrowed,
      ...(from === undefined ? {} : { 'placedAt[gte]': from }),
      ...(to === undefined ? {} : { 'placedAt[lt]': to }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
    // The store's days cannot be told before its time zone is known.
    enabled: !dated || timeZone !== undefined,
  });
  // The list shows the open orders first: without one there may still be others to export.
  const any = useQuery({
    ...ordersQuery(api, store.id, { limit: 1, sort: search.sort }),
    enabled: orders.data?.data.length === 0,
  });
  const isEmpty = orders.data?.data.length === 0 && any.data?.data.length === 0;
  // The chip names the customer whose orders these are, for a role that may see customers.
  const customer = useQuery({
    ...customerQuery(api, store.id, search.customer ?? ''),
    enabled: search.customer !== undefined && can(store, 'customers:read'),
  });
  const filter = (change: Partial<OrderSearch>) => {
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const chip = (key: keyof OrderSearch, label: string | undefined): ActiveFilter[] =>
    label === undefined
      ? []
      : [
          {
            key,
            label,
            onRemove: () => {
              filter({ [key]: undefined });
            },
          },
        ];
  // A day is the same date in every time zone: it is read and written in UTC.
  const dayText = (day: string) =>
    new Intl.DateTimeFormat(formatters.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(day),
    );
  const active: ActiveFilter[] = [
    ...chip(
      'status',
      search.status && t(search.status === 'all' ? 'anyStatus' : `statuses.${search.status}`),
    ),
    ...chip('payment', search.payment && t(`financial.${messageKeyOf(search.payment)}`)),
    ...chip(
      'fulfillment',
      search.fulfillment && t(`fulfillment.${messageKeyOf(search.fulfillment)}`),
    ),
    ...chip('tag', search.tag && t('taggedWith', { tag: search.tag })),
    ...chip('from', search.from && t('placedFrom', { date: dayText(search.from) })),
    ...chip('to', search.to && t('placedTo', { date: dayText(search.to) })),
    ...chip(
      'customer',
      search.customer &&
        (customer.data === undefined
          ? t('ofOneCustomer')
          : t('ofCustomer', { name: customerName(customer.data) })),
    ),
  ];

  return (
    <Page>
      <PageHeader
        title={t('title')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={isEmpty || (dated && timeZone === undefined)}
              onClick={() => {
                setExporting(true);
              }}
            >
              {t('export')}
            </Button>
            {can(store, 'orders:write') ? (
              <Button asChild>
                <Link to="/stores/$storeId/orders/drafts/new" params={{ storeId: store.id }}>
                  {t('create')}
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <ExportDialog
        store={store}
        kind="order_export"
        filters={{
          ...narrowed,
          ...(from === undefined ? {} : { placedFrom: from }),
          ...(to === undefined ? {} : { placedBefore: to }),
        }}
        open={exporting}
        onOpenChange={setExporting}
      />
      <search className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox
            label={t('search')}
            value={search.q ?? ''}
            onSearch={(q) => {
              filter({ q: q === '' ? undefined : q });
            }}
          />
          <ChoiceFilter
            label={t('status')}
            value={status === 'all' ? undefined : status}
            anyLabel={t('anyStatus')}
            options={ORDER_STATUS_VALUES.map((value) => ({ value, label: t(`statuses.${value}`) }))}
            onChange={(next) => {
              filter({ status: next === 'open' ? undefined : (next ?? 'all') });
            }}
          />
          <ChoiceFilter
            label={t('payment')}
            value={search.payment}
            anyLabel={t('anyPayment')}
            options={ORDER_FINANCIAL_STATUS_VALUES.map((value) => ({
              value,
              label: t(`financial.${messageKeyOf(value)}`),
            }))}
            onChange={(payment) => {
              filter({ payment });
            }}
          />
          <ChoiceFilter
            label={t('fulfillmentStatus')}
            value={search.fulfillment}
            anyLabel={t('anyFulfillment')}
            options={ORDER_FULFILLMENT_STATUS_VALUES.map((value) => ({
              value,
              label: t(`fulfillment.${messageKeyOf(value)}`),
            }))}
            onChange={(fulfillment) => {
              filter({ fulfillment });
            }}
          />
          <ChoiceFilter
            label={t('sort')}
            value={search.sort ?? '-placedAt'}
            options={SORTS.map((sort) => ({ value: sort, label: t(`sorts.${sortKeyOf(sort)}`) }))}
            onChange={(sort) => {
              filter({ sort: sort === '-placedAt' ? undefined : sort });
            }}
          />
          <Button
            variant="secondary"
            aria-expanded={showsMore}
            onClick={() => {
              setShowsMore(!showsMore);
            }}
          >
            <SlidersHorizontalIcon aria-hidden />
            {tLists('moreFilters')}
          </Button>
        </div>
        {showsMore ? (
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox
              label={t('tag')}
              value={search.tag ?? ''}
              onSearch={(tag) => {
                filter({ tag: tag === '' ? undefined : tag });
              }}
            />
            <DayFilter
              label={t('from')}
              value={search.from}
              max={search.to}
              onChange={(day) => {
                filter({ from: day });
              }}
            />
            <DayFilter
              label={t('to')}
              value={search.to}
              min={search.from}
              onChange={(day) => {
                filter({ to: day });
              }}
            />
          </div>
        ) : null}
        <FilterChips filters={active} />
        <SavedViews
          api={api}
          store={store}
          list="orders"
          search={search}
          onOpen={(query) => {
            void navigate({ search: orderSearch.parse(query) });
          }}
        />
      </search>
      {orders.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : orders.isError ? (
        <ListFailed error={orders.error} retry={() => void orders.refetch()} />
      ) : orders.data.data.length === 0 ? (
        search.q !== undefined || active.length > 0 ? (
          <EmptyState
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  void navigate({ search: {} });
                }}
              >
                {tLists('clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ReceiptTextIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={
              can(store, 'orders:write') ? (
                <Button asChild>
                  <Link to="/stores/$storeId/orders/drafts/new" params={{ storeId: store.id }}>
                    {t('create')}
                  </Link>
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <OrderTable orders={orders.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={orders.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = orders.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

function DayFilter({
  label,
  value,
  min,
  max,
  onChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly onChange: (day: string | undefined) => void;
}): JSX.Element {
  const id = useId();
  return (
    <FilterField id={id} label={label}>
      <DateInput
        id={id}
        className={IN_FIELD}
        value={value ?? ''}
        min={min}
        max={max}
        onChange={(day) => {
          onChange(day === '' ? undefined : day);
        }}
      />
    </FilterField>
  );
}

const columns = dataTableColumns<OrderSummary>();

function OrderTable({ orders }: { readonly orders: readonly OrderSummary[] }): JSX.Element {
  const t = useTranslations('admin.orders');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('name', {
        header: t('columns.order'),
        cell: ({ row, getValue }) => (
          <span className="flex flex-wrap items-center gap-2">
            <Link
              to="/stores/$storeId/orders/$orderId"
              params={{ storeId: store.id, orderId: row.original.id }}
              className="font-medium hover:underline"
            >
              <bdi>{getValue()}</bdi>
            </Link>
            {row.original.status === 'open' ? null : (
              <Badge tone={STATUS_TONES[row.original.status]}>
                {t(`statuses.${row.original.status}`)}
              </Badge>
            )}
            {row.original.test ? <Badge tone="warning">{t('test')}</Badge> : null}
          </span>
        ),
      }),
      columns.accessor('placedAt', {
        header: t('columns.placedAt'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.dateTime(new Date(getValue()))}</span>
        ),
      }),
      columns.accessor(({ customerName: name, email }) => (name === '' ? email : name), {
        id: 'customer',
        header: t('columns.customer'),
      }),
      columns.accessor('financialStatus', {
        header: t('columns.payment'),
        cell: ({ getValue }) => (
          <Badge tone={FINANCIAL_TONES[getValue()]}>
            {t(`financial.${messageKeyOf(getValue())}`)}
          </Badge>
        ),
      }),
      columns.accessor('fulfillmentStatus', {
        header: t('columns.fulfillment'),
        cell: ({ getValue }) => (
          <Badge tone={FULFILLMENT_TONES[getValue()]}>
            {t(`fulfillment.${messageKeyOf(getValue())}`)}
          </Badge>
        ),
      }),
      columns.accessor('itemCount', {
        header: t('columns.items'),
        cell: ({ getValue }) => t('items', { count: getValue() }),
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
      data={orders}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{
        inline: ['customer', 'total', 'financialStatus', 'fulfillmentStatus'],
        hidden: ['itemCount'],
      }}
      endColumns={['total']}
      caption={t('title')}
      onOpenRow={(order) => {
        void navigate({
          to: '/stores/$storeId/orders/$orderId',
          params: { storeId: store.id, orderId: order.id },
        });
      }}
    />
  );
}
