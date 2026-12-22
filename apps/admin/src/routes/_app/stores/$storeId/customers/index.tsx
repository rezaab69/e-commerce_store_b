import { CUSTOMER_LISTED_STATES, SEARCH_MAX_LENGTH } from '@sb/contracts';
import { isCurrencyCode, money } from '@sb/core';
import {
  Badge,
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { UsersIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { customersQuery, type CustomerSummary } from '../../../../../api.ts';
import { customerName } from '../../../../../customers/customer-form.ts';
import { sortKeyOf } from '../../../../../errors.ts';
import {
  type ActiveFilter,
  ChoiceFilter,
  FilterChips,
  SearchBox,
} from '../../../../../lists/filters.tsx';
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

const SORTS = ['-createdAt', 'createdAt', '-updatedAt'] as const;

const customerSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  state: z.enum(CUSTOMER_LISTED_STATES).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

type CustomerSearch = z.output<typeof customerSearch>;

/** The customer list (CUS-001, P4.3.6). */
export const Route = createFileRoute('/_app/stores/$storeId/customers/')({
  validateSearch: customerSearch,
  component: CustomersPage,
});

const PAGE_SIZE = 25;

function CustomersPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="customers:read">
      <Customers />
    </RequirePermission>
  );
}

function Customers(): JSX.Element {
  const t = useTranslations('admin.customers');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const customers = useQuery(
    customersQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: search.sort,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.state === undefined ? {} : { state: search.state }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const filter = (change: Partial<CustomerSearch>) => {
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const filtered = search.q !== undefined || search.state !== undefined;
  const active: ActiveFilter[] =
    search.state === undefined
      ? []
      : [
          {
            key: 'state',
            label: t(`states.${search.state}`),
            onRemove: () => {
              filter({ state: undefined });
            },
          },
        ];
  const add = can(store, 'customers:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/customers/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} actions={add ?? null} />
      <search className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <SearchBox
            label={t('search')}
            value={search.q ?? ''}
            onSearch={(q) => {
              filter({ q: q === '' ? undefined : q });
            }}
          />
          <ChoiceFilter
            label={t('state')}
            value={search.state}
            anyLabel={t('anyState')}
            options={CUSTOMER_LISTED_STATES.map((state) => ({
              value: state,
              label: t(`states.${state}`),
            }))}
            onChange={(state) => {
              filter({ state });
            }}
          />
          <ChoiceFilter
            label={t('sort')}
            value={search.sort ?? '-createdAt'}
            options={SORTS.map((sort) => ({ value: sort, label: t(`sorts.${sortKeyOf(sort)}`) }))}
            onChange={(sort) => {
              filter({ sort: sort === '-createdAt' ? undefined : sort });
            }}
          />
        </div>
        <FilterChips filters={active} />
      </search>
      {customers.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : customers.isError ? (
        <ListFailed error={customers.error} retry={() => void customers.refetch()} />
      ) : customers.data.data.length === 0 ? (
        filtered ? (
          <EmptyState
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
            icon={<UsersIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={add}
          />
        )
      ) : (
        <>
          <CustomerTable customers={customers.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={customers.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = customers.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </div>
  );
}

const columns = dataTableColumns<CustomerSummary>();

const TONES = { guest: 'neutral', registered: 'success', disabled: 'danger' } as const;

function CustomerTable({
  customers,
}: {
  readonly customers: readonly CustomerSummary[];
}): JSX.Element {
  const t = useTranslations('admin.customers');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor(customerName, {
        id: 'name',
        header: t('columns.customer'),
        cell: ({ row, getValue }) => (
          <Link
            to="/stores/$storeId/customers/$customerId"
            params={{ storeId: store.id, customerId: row.original.id }}
            className="font-medium hover:underline"
          >
            {getValue()}
          </Link>
        ),
      }),
      columns.accessor('email', { header: t('columns.email') }),
      columns.accessor('state', {
        header: t('columns.account'),
        cell: ({ getValue }) => <Badge tone={TONES[getValue()]}>{t(`states.${getValue()}`)}</Badge>,
      }),
      columns.accessor('marketing', {
        header: t('columns.marketing'),
        cell: ({ getValue }) => (getValue().accepted ? t('subscribed') : t('notSubscribed')),
      }),
      columns.accessor('ordersCount', {
        header: t('columns.orders'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('totalSpent', {
        header: t('columns.spent'),
        cell: ({ getValue }) => {
          const { amount, currency } = getValue();
          return isCurrencyCode(currency) ? formatters.money(money(amount, currency)) : '';
        },
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={customers}
      columns={definitions}
      getRowId={({ id }) => id}
      caption={t('title')}
      onOpenRow={(customer) => {
        void navigate({
          to: '/stores/$storeId/customers/$customerId',
          params: { storeId: store.id, customerId: customer.id },
        });
      }}
    />
  );
}
