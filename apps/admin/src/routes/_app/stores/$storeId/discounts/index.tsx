import { DISCOUNT_STATES, SEARCH_MAX_LENGTH } from '@sb/contracts';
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
  RowTitle,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { SearchXIcon, TagIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Discount, discountsQuery } from '../../../../../api.ts';
import {
  DISCOUNT_TONES,
  nameOf,
  useDiscountSummary,
} from '../../../../../discounts/discount-text.ts';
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

const discountSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  state: z.enum(DISCOUNT_STATES).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

type DiscountSearch = z.output<typeof discountSearch>;

/** The discount list (DSC-001, P4.5.5). */
export const Route = createFileRoute('/_app/stores/$storeId/discounts/')({
  validateSearch: discountSearch,
  component: DiscountsPage,
});

const PAGE_SIZE = 25;

function DiscountsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="discounts:read">
      <Discounts />
    </RequirePermission>
  );
}

function Discounts(): JSX.Element {
  const t = useTranslations('admin.discounts');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const discounts = useQuery(
    discountsQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: search.sort,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.state === undefined ? {} : { state: search.state }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const filter = (change: Partial<DiscountSearch>) => {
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
  const add = can(store, 'discounts:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/discounts/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;

  return (
    <Page>
      <PageHeader
        title={t('title')}
        actions={
          <>
            <Button asChild variant="secondary">
              <Link to="/stores/$storeId/discounts/report" params={{ storeId: store.id }}>
                {t('report.open')}
              </Link>
            </Button>
            {add}
          </>
        }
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
            options={DISCOUNT_STATES.map((state) => ({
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
      {discounts.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : discounts.isError ? (
        <ListFailed error={discounts.error} retry={() => void discounts.refetch()} />
      ) : discounts.data.data.length === 0 ? (
        filtered ? (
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
            icon={<TagIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={add}
          />
        )
      ) : (
        <>
          <DiscountTable discounts={discounts.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={discounts.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = discounts.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<Discount>();

function DiscountTable({ discounts }: { readonly discounts: readonly Discount[] }): JSX.Element {
  const t = useTranslations('admin.discounts');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const summary = useDiscountSummary(formatters);
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor(nameOf, {
        id: 'code',
        header: t('columns.code'),
        cell: ({ row, getValue }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/discounts/$discountId"
              params={{ storeId: store.id, discountId: row.original.id }}
              className="font-medium hover:underline"
            >
              {getValue()}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('automatic', {
        header: t('columns.method'),
        cell: ({ getValue }) =>
          getValue() ? t('editor.methods.automatic') : t('editor.methods.code'),
      }),
      columns.accessor(summary, { id: 'discount', header: t('columns.discount') }),
      columns.accessor('state', {
        header: t('columns.state'),
        cell: ({ getValue }) => (
          <Badge tone={DISCOUNT_TONES[getValue()]}>{t(`states.${getValue()}`)}</Badge>
        ),
      }),
      columns.accessor('usedCount', {
        header: t('columns.used'),
        cell: ({ row, getValue }) => {
          const { usageLimit } = row.original;
          const used = formatters.number(getValue());
          return usageLimit === null
            ? t('used', { used })
            : t('usedOf', { used, limit: formatters.number(usageLimit) });
        },
      }),
      columns.accessor('startsAt', {
        header: t('columns.dates'),
        cell: ({ row, getValue }) => {
          const { endsAt } = row.original;
          const start = formatters.date(new Date(getValue()));
          return endsAt === null
            ? t('from', { start })
            : t('between', { start, end: formatters.date(new Date(endsAt)) });
        },
      }),
    ],
    [t, store.id, formatters, summary],
  );
  return (
    <DataTable
      data={discounts}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['discount', 'state'], hidden: ['automatic'] }}
      endColumns={['usedCount']}
      caption={t('title')}
      onOpenRow={(discount) => {
        void navigate({
          to: '/stores/$storeId/discounts/$discountId',
          params: { storeId: store.id, discountId: discount.id },
        });
      }}
    />
  );
}
