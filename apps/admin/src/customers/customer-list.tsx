// The list of customers (CUS-001, P4.3.6) with its filters, and that of the subscribers (MKT-003),
// which is the same list with the marketing filter set: search, export and import are the same.
import { CUSTOMER_LISTED_STATES } from '@sb/contracts';
import {
  Button,
  DropdownMenuItem,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { SearchXIcon, UsersIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, customersQuery, type MeStore, segmentQuery } from '../api.ts';
import { ExportDialog } from '../bulk/export-dialog.tsx';
import { ImportWizard } from '../bulk/import-wizard.tsx';
import { sortKeyOf } from '../errors.ts';
import { type ActiveFilter, ChoiceFilter, FilterChips, SearchBox } from '../lists/filters.tsx';
import { SavedViews } from '../lists/saved-views.tsx';
import { ListFailed } from '../lists/list-failed.tsx';
import { firstPage, nextPage, previousPage } from '../lists/pages.ts';
import { can } from '../shell/navigation.ts';
import {
  CUSTOMER_SORTS,
  type CustomerSearch,
  customerSearch,
  MARKETING_ANSWERS,
} from './customer-search.ts';
import { CustomerTable } from './customer-table.tsx';
import { MoreActions } from '../lists/more-actions.tsx';

const PAGE_SIZE = 25;

export function CustomerList({
  api,
  store,
  search,
  onSearch,
  subscribers = false,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly search: CustomerSearch;
  readonly onSearch: (change: (current: CustomerSearch) => CustomerSearch) => void;
  readonly subscribers?: boolean;
}): JSX.Element {
  const t = useTranslations('admin.customers');
  const tLists = useTranslations('admin.lists');
  const tBulk = useTranslations('admin.bulk');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const filters = {
    ...(search.q === undefined ? {} : { q: search.q }),
    ...(search.state === undefined ? {} : { state: search.state }),
    ...(search.tag === undefined ? {} : { tag: search.tag }),
    ...(search.segment === undefined ? {} : { segmentId: search.segment }),
    ...(subscribers
      ? { marketing: 'subscribed' as const }
      : search.marketing === undefined
        ? {}
        : { marketing: search.marketing }),
  };
  const customers = useQuery(
    customersQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: search.sort,
      ...filters,
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const segment = useQuery({
    ...segmentQuery(api, store.id, search.segment ?? ''),
    enabled: search.segment !== undefined,
  });
  const filter = (change: Partial<CustomerSearch>) => {
    onSearch((current) => firstPage({ ...current, ...change }));
  };
  const chip = (key: 'state' | 'marketing' | 'tag' | 'segment', label: string): ActiveFilter => ({
    key,
    label,
    onRemove: () => {
      filter({ [key]: undefined });
    },
  });
  const active: ActiveFilter[] = [
    ...(search.state === undefined ? [] : [chip('state', t(`states.${search.state}`))]),
    ...(search.marketing === undefined || subscribers
      ? []
      : [
          chip(
            'marketing',
            search.marketing === 'subscribed' ? t('subscribed') : t('notSubscribed'),
          ),
        ]),
    ...(search.tag === undefined ? [] : [chip('tag', t('taggedWith', { tag: search.tag }))]),
    ...(search.segment === undefined
      ? []
      : [chip('segment', t('inSegment', { name: segment.data?.name ?? '…' }))]),
  ];
  const filtered = search.q !== undefined || active.length > 0;
  const editable = can(store, 'customers:write');
  const mayExport = can(store, 'customers:export');
  const isEmpty = !filtered && search.cursor === undefined && customers.data?.data.length === 0;
  const add = editable ? (
    <Button asChild>
      <Link to="/stores/$storeId/customers/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;

  return (
    <Page>
      <PageHeader
        title={subscribers ? t('subscribersTitle') : t('title')}
        {...(subscribers ? { description: t('subscribersDescription') } : {})}
        actions={
          <>
            {editable || mayExport ? (
              <MoreActions>
                {mayExport ? (
                  <DropdownMenuItem
                    disabled={isEmpty}
                    onSelect={() => {
                      setExporting(true);
                    }}
                  >
                    {tBulk('exportCustomers')}
                  </DropdownMenuItem>
                ) : null}
                {editable ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      setImporting(true);
                    }}
                  >
                    {tBulk('importCustomers')}
                  </DropdownMenuItem>
                ) : null}
              </MoreActions>
            ) : null}
            {subscribers ? null : add}
          </>
        }
      />
      <ImportWizard
        store={store}
        kind="customer_import"
        open={importing}
        onOpenChange={setImporting}
      />
      <ExportDialog
        store={store}
        kind="customer_export"
        filters={filters}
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
          {subscribers ? null : (
            <ChoiceFilter
              label={t('marketing')}
              value={search.marketing}
              anyLabel={t('anyMarketing')}
              options={MARKETING_ANSWERS.map((value) => ({
                value,
                label: value === 'subscribed' ? t('subscribed') : t('notSubscribed'),
              }))}
              onChange={(marketing) => {
                filter({ marketing });
              }}
            />
          )}
          <ChoiceFilter
            label={t('sort')}
            value={search.sort ?? '-createdAt'}
            options={CUSTOMER_SORTS.map((sort) => ({
              value: sort,
              label: t(`sorts.${sortKeyOf(sort)}`),
            }))}
            onChange={(sort) => {
              filter({ sort: sort === '-createdAt' ? undefined : sort });
            }}
          />
        </div>
        <FilterChips filters={active} />
        {subscribers ? null : (
          <SavedViews
            api={api}
            store={store}
            list="customers"
            search={search}
            onOpen={(query) => {
              onSearch(() => customerSearch.parse(query));
            }}
          />
        )}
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
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  onSearch(() => ({}));
                }}
              >
                {tLists('clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<UsersIcon aria-hidden />}
            title={subscribers ? t('subscribersEmptyTitle') : t('emptyTitle')}
            description={subscribers ? t('subscribersEmptyDescription') : t('emptyDescription')}
            action={subscribers ? undefined : add}
          />
        )
      ) : (
        <>
          <CustomerTable store={store} customers={customers.data.data} subscribers={subscribers} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={customers.data.page.nextCursor !== null}
            onPrevious={() => {
              onSearch((current) => previousPage(current));
            }}
            onNext={() => {
              const cursor = customers.data.page.nextCursor;
              if (cursor === null) return;
              onSearch((current) => nextPage(current, cursor));
            }}
          />
        </>
      )}
    </Page>
  );
}
