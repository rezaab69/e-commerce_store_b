import { COLLECTION_KINDS, SEARCH_MAX_LENGTH } from '@sb/contracts';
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
import { LayersIcon, SearchXIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Collection, collectionsQuery } from '../../../../../api.ts';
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

const SORTS = ['-updatedAt', 'title', '-title', '-createdAt', 'createdAt'] as const;

const collectionSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  kind: z.enum(COLLECTION_KINDS).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

type CollectionSearch = z.output<typeof collectionSearch>;

/** The collection list (CAT-004, P2.6.3). */
export const Route = createFileRoute('/_app/stores/$storeId/collections/')({
  validateSearch: collectionSearch,
  component: CollectionsPage,
});

const PAGE_SIZE = 25;

function CollectionsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="collections:read">
      <Collections />
    </RequirePermission>
  );
}

function Collections(): JSX.Element {
  const t = useTranslations('admin.collections');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const collections = useQuery(
    collectionsQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: search.sort,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.kind === undefined ? {} : { kind: search.kind }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const filter = (change: Partial<CollectionSearch>) => {
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const filtered = search.q !== undefined || search.kind !== undefined;
  const active: ActiveFilter[] =
    search.kind === undefined
      ? []
      : [
          {
            key: 'kind',
            label: t(`kinds.${search.kind}`),
            onRemove: () => {
              filter({ kind: undefined });
            },
          },
        ];
  const add = can(store, 'collections:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/collections/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;

  return (
    <Page>
      <PageHeader title={t('title')} actions={add ?? null} />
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
            label={t('kind')}
            value={search.kind}
            anyLabel={t('anyKind')}
            options={COLLECTION_KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))}
            onChange={(kind) => {
              filter({ kind });
            }}
          />
          <ChoiceFilter
            label={t('sort')}
            value={search.sort ?? '-updatedAt'}
            options={SORTS.map((sort) => ({ value: sort, label: t(`sorts.${sortKeyOf(sort)}`) }))}
            onChange={(sort) => {
              filter({ sort: sort === '-updatedAt' ? undefined : sort });
            }}
          />
        </div>
        <FilterChips filters={active} />
      </search>
      {collections.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : collections.isError ? (
        <ListFailed error={collections.error} retry={() => void collections.refetch()} />
      ) : collections.data.data.length === 0 ? (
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
            icon={<LayersIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={add}
          />
        )
      ) : (
        <>
          <CollectionTable collections={collections.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={collections.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = collections.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<Collection>();

function CollectionTable({
  collections,
}: {
  readonly collections: readonly Collection[];
}): JSX.Element {
  const t = useTranslations('admin.collections');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.collection'),
        cell: ({ row }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/collections/$collectionId"
              params={{ storeId: store.id, collectionId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('kind', {
        header: t('columns.kind'),
        cell: ({ getValue }) => t(`kinds.${getValue()}`),
      }),
      columns.accessor('productsCount', {
        header: t('columns.products'),
        cell: ({ row }) =>
          row.original.membershipPending
            ? t('updating', { count: row.original.productsCount })
            : formatters.number(row.original.productsCount),
      }),
      columns.accessor('published', {
        header: t('columns.visibility'),
        cell: ({ getValue }) => (
          <Badge tone={getValue() ? 'success' : 'neutral'}>
            {getValue() ? t('published') : t('hidden')}
          </Badge>
        ),
      }),
      columns.accessor('updatedAt', {
        header: t('columns.updated'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.date(new Date(getValue()))}</span>
        ),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={collections}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['published'], hidden: ['updatedAt'] }}
      endColumns={['productsCount']}
      caption={t('title')}
      onOpenRow={(collection) => {
        void navigate({
          to: '/stores/$storeId/collections/$collectionId',
          params: { storeId: store.id, collectionId: collection.id },
        });
      }}
    />
  );
}
